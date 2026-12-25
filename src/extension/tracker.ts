import WebSocket from "ws";
import {NodeCG} from "./nodecg";
import {sheets} from "@googleapis/sheets";
import {BidChallenge, Donation, Run} from "../nodecg/replicants";
import {klona as clone} from "klona/json";
import {zipObject} from "./lib/array";
import {
	ANONYMOUS_DONOR,
	type TrackerBid,
	type TrackerDonation,
	type TrackerEvent,
	type TrackerPage,
	type TrackerRun,
	type TrackerTalent,
} from "./tracker-api";

// tracker の API v2 は 1 ページ最大 500 件
const PAGE_LIMIT = 500;

const WS_RECONNECT_MS = 10 * 1000;
const WS_HANDSHAKE_TIMEOUT_MS = 10 * 1000;
// この間隔で ping を送り、次の ping までに応答がなければ切断とみなす
const WS_PING_INTERVAL_MS = 15 * 1000;

let eventName: string | null = null;

export const getEventName = () => {
	return eventName;
};

export const tracker = async (nodecg: NodeCG) => {
	const {default: got} = await import("got");

	const log = new nodecg.Logger("tracker");
	const trackerConfig = nodecg.bundleConfig.tracker;
	const {googleApiKey, commentatorSheet} = nodecg.bundleConfig;

	// 前回の起動時の値が残っているので、起動のたびに初期化する
	const wsStatusRep = nodecg.Replicant("tracker-websocket-status");
	wsStatusRep.value = {
		state: "unconfigured",
		url: "",
		since: Date.now(),
		lastMessageAt: null,
		error: null,
	};

	if (!trackerConfig) {
		log.warn("tracker is not configured in the bundle config");
		return;
	}

	const scheduleRep = nodecg.Replicant("schedule");
	const donationTotalRep = nodecg.Replicant("donation-total");
	const bidwarRep = nodecg.Replicant("bid-war");
	const bidChallengeRep = nodecg.Replicant("bid-challenge");
	const runnersRep = nodecg.Replicant("runners");
	const donationsRep = nodecg.Replicant("donations");
	const checklistRep = nodecg.Replicant("checklist");

	const schema = trackerConfig.secure ? "https" : "http";
	const apiUrl = (path: string) =>
		new URL(
			`/api/v2/events/${trackerConfig.event}/${path}`,
			`${schema}://${trackerConfig.domain}`,
		);

	// 一覧の API を、最後のページまで読んで 1 つの配列にする
	const requestList = async <T>(path: string) => {
		const items: T[] = [];
		for (let offset = 0; ; offset += PAGE_LIMIT) {
			const url = apiUrl(path);
			url.searchParams.set("limit", String(PAGE_LIMIT));
			url.searchParams.set("offset", String(offset));
			const page = await got.get(url.href).json<TrackerPage<T>>();
			items.push(...page.results);
			if (!page.next || page.results.length === 0) {
				return items;
			}
		}
	};

	const updateEventData = async () => {
		try {
			const url = apiUrl("");
			url.searchParams.set("totals", "");
			const event = await got.get(url.href).json<TrackerEvent>();

			eventName = event.name || null;

			const total = event.donation_total ?? event.amount;
			if (typeof total === "number") {
				donationTotalRep.value = total;
			}
		} catch (error) {
			log.error(error);
		}
	};

	const sheetsApi = sheets({version: "v4", auth: googleApiKey});
	const fetchCommentators = async () => {
		try {
			const res = await sheetsApi.spreadsheets.values.batchGet({
				spreadsheetId: commentatorSheet,
				ranges: ["解説応募"],
			});
			const sheetValues = res.data.valueRanges;
			if (!sheetValues?.[0]?.values) {
				throw new Error("Could not get values from spreadsheet");
			}
			const [labels, ...contents] = sheetValues[0].values;
			if (!labels) {
				throw new Error("Could not get values from spreadsheet");
			}
			const rawData = contents.map((content) => zipObject(labels, content));
			return rawData.map((el) => {
				return {
					name: el["名前 (ニックネーム)"] as string,
					twitter: el["Twitter ID"] as string,
					twitch: el["Twitch ID"] as string,
					nico: el["ニコニココミュニティ ID"] as string,
					youtube: el["YouTube ハンドル"] as string,
					gameCategory: el["担当ゲームカテゴリ"] as string,
				};
			});
		} catch (error: any) {
			log.error(error.message);
			return [];
		}
	};

	const updateRuns = async () => {
		try {
			const prevSchedule = scheduleRep.value ? clone(scheduleRep.value) : [];
			const [runs, runners, commentators] = await Promise.all([
				requestList<TrackerRun>("runs/"),
				requestList<TrackerTalent>("talent/"),
				fetchCommentators(),
			]);
			scheduleRep.value = runs
				.filter((run) => {
					// バックアップゲームをスケジュールから除外
					return run.order !== null;
				})
				.sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
				.map<Run>((run, index) => {
					const prevCompletedChecklist =
						prevSchedule.find((prevRun) => prevRun.pk === run.id)
							?.completedChecklist ?? [];
					const runCommentators = commentators
						.filter((commentator) => {
							return commentator.gameCategory.endsWith(`- ${run.id}`);
						})
						.map((commentator) => ({
							name: commentator.name,
							twitch: commentator.twitch,
							twitter: commentator.twitter,
							nico: commentator.nico,
						}));
					return {
						pk: run.id,
						index,
						title: run.name,
						englishTitle: run.twitch_name,
						category: run.category,
						platform: run.console,
						releaseYear: run.release_year,
						runDuration: run.run_time,
						setupDuration: run.setup_time,
						camera: true,
						// 走者は RTA の中にそのまま入っている
						runners: run.runners.map((runner) => ({
							pk: runner.id,
							name: runner.name,
							twitch: runner.twitch,
							nico: runner.nico,
							youtube: runner.youtube,
							twitter: runner.twitter,
							camera: true,
						})),
						commentators: [
							runCommentators[0] ?? null,
							runCommentators[1] ?? null,
						],
						twitchGameId: run.twitch_name,
						completedChecklist:
							checklistRep.value
								?.filter((checklist) => {
									return prevCompletedChecklist.includes(checklist.pk);
								})
								.map((checklist) => checklist.pk) ?? [],
					};
				});
			runnersRep.value = runners.map((runner) => runner.name);
		} catch (error) {
			log.error(error);
		}
	};

	const updateBids = async () => {
		try {
			// v2 では親の寄付額投票・選択肢・寄付額チャレンジが 1 つの一覧で返る。
			// RTA の名前と順番は入っていないので、RTA の一覧と突き合わせる
			const [allBids, runs] = await Promise.all([
				requestList<TrackerBid>("bids/"),
				requestList<TrackerRun>("runs/"),
			]);
			const runById = new Map(runs.map((run) => [run.id, run]));
			const runOrder = (bid: TrackerBid) =>
				(bid.speedrun !== null ? runById.get(bid.speedrun)?.order : null) ??
				Number.MAX_SAFE_INTEGER;
			const runName = (bid: TrackerBid) =>
				(bid.speedrun !== null ? runById.get(bid.speedrun)?.name : null) ?? "";

			const bids = allBids.filter((bid) => bid.parent === null);
			const openTargets = allBids.filter(
				(target) => target.parent !== null && target.state === "OPENED",
			);
			const updatedBidWars = bids
				.filter((bid) => bid.state === "OPENED" && !bid.istarget)
				.sort((a, b) => runOrder(a) - runOrder(b))
				.map((bid) => {
					return {
						pk: bid.id,
						name: bid.name,
						game: runName(bid),
						targets: openTargets
							.filter((target) => target.parent === bid.id)
							.sort((a, b) => Number(b.total) - Number(a.total))
							.map((target) => {
								return {
									pk: target.id,
									name: target.name,
									total: Number(target.total),
									percent:
										Number(bid.total) === 0
											? 0
											: Number(target.total) / Number(bid.total),
								};
							}),
					};
				});
			bidwarRep.value = updatedBidWars;

			const updatedBidChallenges = bids
				.filter(
					(bid) =>
						bid.state === "OPENED" && bid.istarget && Number(bid.goal) > 0,
				)
				.sort((a, b) => runOrder(a) - runOrder(b))
				.map((bid): BidChallenge[number] => ({
					pk: bid.id,
					name: bid.name,
					game: runName(bid),
					goal: Number(bid.goal),
					total: Number(bid.total),
					percent:
						Number(bid.total) === 0 ? 0 : Number(bid.total) / Number(bid.goal),
				}));
			bidChallengeRep.value = updatedBidChallenges;
		} catch (error) {
			log.error(error);
		}
	};

	const updateDonations = async () => {
		try {
			const lastDonations = Object.fromEntries(
				donationsRep.value?.map((d) => [d.pk, d]) || [],
			);
			const donations = await requestList<TrackerDonation>("donations/");

			const updated = donations
				.sort((a, b) => b.id - a.id)
				.filter(
					(donation): donation is TrackerDonation & {comment: string} =>
						!!donation.comment,
				)
				.map((donation): Donation => {
					const exists = lastDonations[donation.id];
					return {
						pk: donation.id,
						name:
							donation.donor_name === ANONYMOUS_DONOR
								? null
								: donation.donor_name,
						amount: Number(donation.amount),
						comment: donation.comment,
						featured: exists?.featured || false,
					};
				});
			donationsRep.value = updated;
		} catch (error) {
			log.error(error);
		}
	};

	updateEventData();
	updateRuns();
	updateBids();
	updateDonations();
	setInterval(() => {
		updateEventData();
		updateRuns();
		updateBids();
		updateDonations();
	}, 10 * 1000);

	const connectWebSocket = () => {
		if (!trackerConfig.websocket) {
			log.warn(
				"`websocket` config is empty. NodeCG will not connect to donation tracker's WebSocket.",
			);
			return;
		}

		const schema = trackerConfig.secure ? "wss" : "ws";
		const url = new URL(
			trackerConfig.websocket,
			`${schema}://${trackerConfig.domain}`,
		);
		log.warn("connecting websocket", url.href);

		const setStatus = (
			state: "connecting" | "connected" | "disconnected",
			error: string | null = null,
		) => {
			const prev = wsStatusRep.value;
			wsStatusRep.value = {
				state,
				url: url.href,
				// 再接続に失敗し続けている間は、最初に切れた時刻を残す
				since: prev?.state === state ? prev.since : Date.now(),
				lastMessageAt: prev?.lastMessageAt ?? null,
				error,
			};
		};
		// 再接続のときは、つながるまで disconnected のままにする
		if (wsStatusRep.value?.state !== "disconnected") {
			setStatus("connecting");
		}

		const ws = new WebSocket(url.href, {
			origin: url.href,
			handshakeTimeout: WS_HANDSHAKE_TIMEOUT_MS,
		});
		let errorMessage: string | null = null;

		// ケーブル抜けなどでは close がすぐに来ないため、ping の応答で確かめる
		let pingTimer: NodeJS.Timeout | undefined;
		let answered = true;
		ws.on("pong", () => {
			answered = true;
		});

		ws.addEventListener("message", ({data}) => {
			try {
				const dataString = String(data);
				log.info(dataString);
				const {amount, new_total: total} = JSON.parse(dataString);
				nodecg.sendMessage("donation", {
					amount: parseInt(amount),
					total: parseInt(total),
				});
				donationTotalRep.value = parseInt(total);
				if (wsStatusRep.value) {
					wsStatusRep.value.lastMessageAt = Date.now();
				}
			} catch (error) {
				log.error(error);
			}
		});
		ws.addEventListener("close", ({wasClean, code, reason}) => {
			log.error("websocket closed:", {wasClean, code, reason});
			clearInterval(pingTimer);
			setStatus(
				"disconnected",
				errorMessage ?? `切断されました (コード ${code})`,
			);
			setTimeout(connectWebSocket, WS_RECONNECT_MS);
		});
		ws.addEventListener("error", ({type, message}) => {
			log.error("websocket error:", {type, message});
			errorMessage = message;
		});
		ws.addEventListener("open", () => {
			log.warn("websocket opened");
			setStatus("connected");
			pingTimer = setInterval(() => {
				if (!answered) {
					errorMessage = "tracker から応答がありません";
					ws.terminate();
					return;
				}
				answered = false;
				ws.ping();
			}, WS_PING_INTERVAL_MS);
		});
	};

	const setFeaturedToDonation = (pk: number) => {
		const donation = donationsRep.value?.find((d) => d.pk === pk);

		if (!donation) {
			return;
		}

		donation.featured = true;
	};

	nodecg.listenFor("donation:push", (donation) => {
		setFeaturedToDonation(donation.pk);
	});

	connectWebSocket();
};
