import type {NodeCG} from "./nodecg";
import type {ObsController, ObsTransition} from "./obs";
import {createWingFader, type FaderRamp} from "./wing-fader";
import {FADER_MIN_DB} from "./lib/fader";
import type {SceneSwitch} from "../nodecg/generated/scene-switch";

/**
 * ダッシュボードの操作で、OBS のシーン・WING のフェーダー・幕間動画をまとめて切り替える。
 *
 * 切替先ごとに 1 本のストリップが対応し、切替先のものを既定値まで上げて、
 * ほかを最下まで下げる。
 *
 *   setup   : セットアップ          → BGM
 *   deckA   : A 卓のゲーム          → A 卓の音をまとめたストリップ
 *   deckB   : B 卓のゲーム          → B 卓の音をまとめたストリップ
 *   video   : 幕間動画              → 動画の音声
 *   cameraA : カメラ (A 卓を映す)   → A 卓の音をまとめたストリップ
 *   cameraB : カメラ (B 卓を映す)   → B 卓の音をまとめたストリップ
 *   credit  : エンドクレジット      → BGM (スティンガーではなくフェードで切り替える)
 *   last    : 最後の告知画像        → (音は変えない。シーンだけを切り替える。フェードで切り替える)
 *
 * カメラは A 卓・B 卓で同じシーンを使う。どちらの卓を映すかは、シーンの中の
 * 映像ソースの表示 / 非表示で切り替える (シーンを切り替える直前に行う)。
 *
 * 流れ (`scene:switch` を受けたとき) は、オーディオ担当が手で行っていた手順と同じ 3 段階。
 * ゲーム画面とトランジションの間は BGM を流さない、という決まりを守るための順番になっている。
 *
 *   1. 前 (before)      : BGM を下げる。動画へ切り替えるときは動画の音声も上げておく。
 *                         下げ切ったことを読み返して確かめてから次へ進む
 *   2. 中 (transition)  : OBS のシーンを切り替え、トランジションの間に A 卓 / B 卓を上げ下げする
 *   3. 後 (after)       : トランジションの映像が終わってから BGM を上げる。動画から離れたときは
 *                         動画の音声を下げる。動画へ切り替えたときは、ここで再生を始める
 *
 * 動画は「動画再生」を 1 回押すと最後まで進む。再生が終わったら自動でセットアップへ切り替え、
 * BGM は既定値ではなく、動画へ切り替える前の位置へ戻す。
 *
 * 使われるトランジションは OBS で選ばれているもの。ただしシーンに「トランジションの上書き」が
 * 設定されていれば、そのシーンへ切り替えるときはそちらが使われる (OBS の機能)。
 * クレジットと最後の告知は、切替の直前にこの上書きを設定して、いつもフェードで切り替わるようにする
 * (エンドロールの前後にスティンガーを入れないため)。
 * 幕間動画からセットアップへ戻るときもフェードで戻す。セットアップへはゲームからも戻るので、
 * こちらは戻る直前にセットアップのシーンへ上書きを付け、トランジションが終わったら外す。
 *
 * 2 の時間はトランジションに合わせる:
 *   - フェードなど時間を設定できるトランジション: その時間
 *   - スティンガー: 映像の長さ。OBS から取得できないので、前回までの実測値を使う。
 *     まだ測っていなければ、切替点 (transition_point) + fallbackDurationMs
 *   - カットなど: fallbackDurationMs
 *
 * 途中で止める条件:
 *   - OBS に繋がっていない、または 1 でフェーダーを確かめられなかった → 切り替えない
 *     (BGM が残ったままゲーム画面に切り替わるのを防ぐ)
 *   - OBS がシーンを切り替えられなかった (シーン名の誤りなど) → 1 で動かしたフェーダーを元に戻す
 *   - 2 以降で WING に届かなくても、シーンは切り替わっているので最後まで進め、
 *     結果を `scene-switch` replicant の warnings に出す
 * 切替の途中で次の操作が来たら、途中の位置から次の切替を始める。
 */

type SceneKey = NonNullable<SceneSwitch["target"]>;
type Phase = SceneSwitch["phase"];
type StripKey = "music" | "deckA" | "deckB" | "video";

// 切替先で上げるストリップ
const STRIP_OF_SCENE: Record<SceneKey, StripKey | null> = {
	setup: "music",
	deckA: "deckA",
	deckB: "deckB",
	video: "video",
	cameraA: "deckA",
	cameraB: "deckB",
	credit: "music",
	// 直前のシーンの音をそのまま引き継ぐ
	last: null,
};

const STRIP_LABEL: Record<StripKey, string> = {
	music: "BGM",
	deckA: "A卓",
	deckB: "B卓",
	video: "動画",
};

const STRIP_KEYS = Object.keys(STRIP_LABEL) as StripKey[];

// ストリップを上げ下げする段階。
//   - BGM は画面に出ていない間だけ流すので、下げるのは前、上げるのは後
//   - 動画の音声は再生中しか鳴らないので、上げるのは前、下げるのは後
//   - A 卓 / B 卓は画面と一緒に出入りするので、トランジションの間
const phaseOf = (key: StripKey, up: boolean): Exclude<Phase, "idle"> => {
	if (key === "music") return up ? "after" : "before";
	if (key === "video") return up ? "before" : "after";
	return "transition";
};

// 動画の再生開始を確かめる間隔と、あきらめるまでの時間。
// OBS のブラウザソースは表示されてから読み込まれるので、最初の指示は届かないことがある
const VIDEO_PLAY_RETRY_MS = 400;
const VIDEO_PLAY_TIMEOUT_MS = 8000;
// 動画の選択や停止を指示してから、グラフィックが状態を書くのを待つ時間
const VIDEO_SETTLE_MS = 200;
// 動画が最後まで再生されたとみなす、終わりからの残り時間 (秒)
const VIDEO_END_MARGIN_S = 0.05;
// スティンガーの映像が終わった通知を、見込みの時刻からどれだけ待つか
const VIDEO_END_GRACE_MS = 1500;

const sleep = (ms: number) =>
	new Promise<void>((resolve) => setTimeout(resolve, ms));

// トランジションの長さの見込み (ms)
const transitionMsOf = (
	transition: ObsTransition | null,
	fallbackMs: number,
): number => {
	if (!transition) return fallbackMs;
	if (transition.durationMs !== null) return transition.durationMs;
	// カットなど、長さのないもの。実測値はほぼ 0 なので使わない
	if (!transition.stinger) return fallbackMs;
	const cutPointMs = transition.cutPointMs ?? 0;
	const measured = transition.measuredTotalMs;
	return measured !== null && measured >= cutPointMs
		? measured
		: cutPointMs + fallbackMs;
};

export const sceneSwitch = (nodecg: NodeCG, obs: ObsController | null) => {
	const log = new nodecg.Logger("scene-switch");
	const obsConfig = nodecg.bundleConfig.obs;
	const cameraSceneName = obsConfig?.cameraSceneName ?? "Camera Only";
	const sceneNames: Record<SceneKey, string> = {
		setup: obsConfig?.setupSceneName ?? "Setup",
		deckA: obsConfig?.deckASceneName ?? "Game A",
		deckB: obsConfig?.deckBSceneName ?? "Game B",
		video: obsConfig?.videoSceneName ?? "動画再生",
		cameraA: cameraSceneName,
		cameraB: cameraSceneName,
		credit: obsConfig?.creditSceneName ?? "Credit",
		last: obsConfig?.lastSceneName ?? "Last(告知",
	};
	// 切替先ごとに決めておくトランジション。エンドロールの前後にはスティンガーを入れず、
	// フェードで切り替える。名前を空にすると上書きを設定しない
	const fixedTransitions: Partial<
		Record<SceneKey, {label: string; name: string; durationMs: number}>
	> = {
		credit: {
			label: "クレジット",
			name: obsConfig?.creditTransitionName ?? "フェード",
			durationMs: obsConfig?.creditTransitionDurationMs ?? 300,
		},
		last: {
			label: "最後の告知",
			name: obsConfig?.lastTransitionName ?? "フェード",
			durationMs: obsConfig?.lastTransitionDurationMs ?? 300,
		},
	};
	// 幕間動画からセットアップへ戻るときだけ使うトランジション。ゲームからセットアップへ戻る
	// ときはスティンガーのままにしたいので、セットアップのシーンに上書きを付けたままにはできない。
	// 戻る直前に付けて、トランジションが終わったら外す。名前を空にすると上書きを使わない
	const videoReturnTransition = {
		label: "幕間動画から戻るとき",
		name: obsConfig?.videoReturnTransitionName ?? "フェード",
		durationMs: obsConfig?.videoReturnTransitionDurationMs ?? 300,
	};
	// カメラのシーンの中にある、それぞれの卓の映像ソース
	const cameraSources = {
		cameraA: obsConfig?.cameraDeckASourceName ?? "INPUT - Game A",
		cameraB: obsConfig?.cameraDeckBSourceName ?? "INPUT - Game B",
	};

	const statusRep = nodecg.Replicant("scene-switch", {persistent: false});
	const configRep = nodecg.Replicant("audio-config");
	const currentSceneRep = nodecg.Replicant("obs-current-scene");
	const videoRep = nodecg.Replicant("video-control");
	const fader = createWingFader(nodecg);

	statusRep.value = {
		running: false,
		phase: "idle",
		target: null,
		startedAt: null,
		durationMs: 0,
		error: null,
		warnings: [],
	};

	// 切替先に合わせて動かすフェーダーを、動かす段階ごとに分けて返す。
	// fromDb は今の位置を読めなかったときの仮の値
	// musicUpDb を渡すと、BGM を上げるときに既定値ではなくその位置まで上げる
	const planFade = (
		target: SceneKey,
		warnings: string[],
		musicUpDb: number | null,
	) => {
		const plan: Record<Exclude<Phase, "idle">, FaderRamp[]> = {
			before: [],
			transition: [],
			after: [],
		};
		const up = STRIP_OF_SCENE[target];
		// 音を変えない切替先では、どのフェーダーにも触らない
		if (up === null) return plan;
		const cfg = configRep.value?.sceneFade;
		if (!cfg?.enabled) return plan;
		if (!configRep.value?.address?.trim()) {
			warnings.push(
				"WING の接続先が未設定のため、フェーダーは動かしていません",
			);
			return plan;
		}
		const upTarget = cfg.strips?.[up]?.target;
		if (!upTarget) {
			warnings.push(
				`${STRIP_LABEL[up]} のストリップが未設定のため、上げるフェーダーがありません`,
			);
		}
		for (const key of STRIP_KEYS) {
			const strip = cfg.strips?.[key];
			if (!strip?.target) continue;
			// 同じストリップが複数の役割に設定されていたら、上げる方だけを動かす
			if (key !== up && strip.target === upTarget) continue;
			plan[phaseOf(key, key === up)].push({
				label: STRIP_LABEL[key],
				target: strip.target,
				fromDb: key === up ? FADER_MIN_DB : strip.levelDb,
				toDb:
					key !== up
						? FADER_MIN_DB
						: key === "music"
							? (musicUpDb ?? strip.levelDb)
							: strip.levelDb,
			});
		}
		return plan;
	};

	// 幕間動画を止めて頭に戻す。グラフィックが開いていれば、指示を受けて自分で状態を直す。
	// 閉じているとき (OBS のブラウザソースは非表示の間は閉じている) は状態が古いまま
	// 残るので、少し待っても直っていなければこちらで直す。すぐに書かないのは、
	// グラフィックの書き込みとぶつからないようにするため
	const stopVideo = () => {
		nodecg.sendMessage("video:stop");
		setTimeout(() => {
			const video = videoRep.value;
			if (video && (video.status !== "pause" || video.current !== 0)) {
				videoRep.value = {...video, status: "pause", current: 0};
			}
		}, VIDEO_SETTLE_MS);
	};

	// 幕間動画の再生を始める。再生が始まるまで指示を繰り返す。始まらなければ false
	const playVideo = (alive: () => boolean): Promise<boolean> =>
		new Promise((resolve) => {
			const finish = (started: boolean) => {
				clearInterval(retry);
				clearTimeout(timeout);
				videoRep.removeListener("change", onChange);
				resolve(started);
			};
			const onChange = () => {
				if (videoRep.value?.status === "play") finish(true);
			};
			const retry = setInterval(() => {
				if (!alive()) finish(false);
				else nodecg.sendMessage("video:play");
			}, VIDEO_PLAY_RETRY_MS);
			const timeout = setTimeout(() => finish(false), VIDEO_PLAY_TIMEOUT_MS);
			nodecg.sendMessage("video:play");
			videoRep.on("change", onChange);
		});

	// 幕間動画の選択。グラフィック (interval-video) も同じ内容を書くが、OBS のブラウザ
	// ソースは非表示の間は閉じているので、こちらでも受けて、表示前でも選べるようにする。
	// グラフィックの書き込みとぶつからないよう、少し待っても変わっていなければ書く
	nodecg.listenFor("video:init", (path) => {
		setTimeout(() => {
			if ((videoRep.value?.path ?? null) === path) return;
			videoRep.value = path
				? {path, current: 0, duration: 0, status: "pause"}
				: null;
		}, VIDEO_SETTLE_MS);
	});

	// カメラのシーンで、映す卓の映像ソースだけを表示する。
	// 先に表示してから隠すので、表示中に切り替えても何も映らない瞬間はできない
	const showCameraSource = async (
		obs: ObsController,
		target: "cameraA" | "cameraB",
	) => {
		const show = cameraSources[target];
		const hide = cameraSources[target === "cameraA" ? "cameraB" : "cameraA"];
		// ソース名を空にしてあれば、表示の切替は行わない (音だけを切り替える)
		if (!show || !hide) return;
		await obs.setSceneItemEnabled(cameraSceneName, show, true);
		await obs.setSceneItemEnabled(cameraSceneName, hide, false);
	};

	let sequence = 0;
	// 動画へ切り替える前の BGM の位置 (dB)。動画から戻るときは、既定値ではなくここへ戻す。
	// 読めなかったときや、もともと下がっていたときは null (既定値へ戻す)
	let musicBeforeVideo: number | null = null;
	// ダッシュボードから再生した動画が終わるのを待っているか。終わったら自動でセットアップへ戻す
	let awaitingVideoEnd = false;
	// 幕間動画から戻るためにセットアップのシーンへ付けた上書きと、それを付けた切替の番号。
	// 付けていなければ null
	let temporaryOverrideBy: number | null = null;

	// 付けた上書きを外す。owner を渡したときは、その切替が付けたものだけを外す
	// (あとから始まった切替が付け直したものを、先の切替が外してしまわないように)
	const removeTemporaryOverride = async (owner?: number) => {
		if (!obs || temporaryOverrideBy === null) return;
		if (owner !== undefined && temporaryOverrideBy !== owner) return;
		temporaryOverrideBy = null;
		try {
			await obs.clearSceneTransitionOverride(sceneNames.setup);
		} catch (error: unknown) {
			log.warn(
				`Failed to clear the transition override of "${sceneNames.setup}":`,
				error,
			);
		}
	};

	// セットアップへ切り替える前に、前回付けたまま残っている上書きを外す
	// (外す前に NodeCG が止まった場合など)。幕間動画から戻るときの設定と同じものだけを外し、
	// 人が OBS で付けた別の上書きには触らない
	const removeLeftoverOverride = async () => {
		if (!obs || !videoReturnTransition.name) return;
		try {
			const override = await obs.getSceneTransitionOverride(sceneNames.setup);
			if (
				override?.name !== videoReturnTransition.name ||
				override.durationMs !== videoReturnTransition.durationMs
			) {
				return;
			}
			await obs.clearSceneTransitionOverride(sceneNames.setup);
			log.info(
				`Cleared a leftover transition override of "${sceneNames.setup}"`,
			);
		} catch (error: unknown) {
			log.warn(
				`Failed to check the transition override of "${sceneNames.setup}":`,
				error,
			);
		}
	};

	const run = async (target: SceneKey) => {
		// 途中の切替があれば止めて、今の位置から始め直す
		const id = ++sequence;
		const alive = () => id === sequence;
		fader.cancel();
		// 人が別の切替を始めたら、動画の終わりでの自動の切替は行わない
		awaitingVideoEnd = false;

		const warnings: string[] = [];
		let startedAt: number | null = null;
		let durationMs = 0;
		const report = (phase: Phase, error: string | null = null) => {
			statusRep.value = {
				running: phase !== "idle",
				phase,
				target,
				startedAt,
				durationMs,
				error,
				warnings: [...warnings],
			};
		};
		const abort = (error: string) => {
			log.error(`${target}: ${error}`);
			report("idle", error);
		};

		if (!obs) {
			abort("OBS の設定がないため、シーンを切り替えられません");
			return;
		}
		if (!obs.isConnected()) {
			abort("OBS に接続していないため、シーンを切り替えられません");
			return;
		}
		if (target === "video" && !videoRep.value) {
			abort("幕間動画が選択されていません");
			return;
		}

		const leavingVideo =
			target !== "video" && currentSceneRep.value === sceneNames.video;
		const plan = planFade(
			target,
			warnings,
			leavingVideo ? musicBeforeVideo : null,
		);
		// すでにそのシーンにいる (カメラで映す卓だけを変える場合など)。
		// OBS のトランジションは起きないので、音だけを短い時間で入れ替える
		const sameScene = currentSceneRep.value === sceneNames[target];
		report("before");

		const allRamps = [...plan.before, ...plan.transition, ...plan.after];

		// 幕間動画からセットアップへ戻るときは、セットアップのシーンに一時的に上書きを付ける。
		// それ以外の切替の前には、前の切替が付けたままの上書きを外しておく
		const returningFromVideo = target === "setup" && leavingVideo && !sameScene;
		if (returningFromVideo && videoReturnTransition.name) {
			try {
				await obs.setSceneTransitionOverride(
					sceneNames.setup,
					videoReturnTransition.name,
					videoReturnTransition.durationMs,
				);
				temporaryOverrideBy = id;
			} catch (error: unknown) {
				// 戻れないと動画の最後の画面が出たままになるので、いつものトランジションで戻る
				warnings.push(
					`${videoReturnTransition.label}のトランジション「${videoReturnTransition.name}」を設定できなかったため、いつものトランジションで戻りました (${
						error instanceof Error ? error.message : String(error)
					})`,
				);
			}
		} else {
			await removeTemporaryOverride();
			if (target === "setup") await removeLeftoverOverride();
		}
		if (!alive()) return;

		// クレジットと最後の告知はフェードで切り替える。OBS のシーンにトランジションの
		// 上書きを設定しておくと、そのシーンへの切替にだけ使われ、ほかの切替には影響しない
		const fixed = fixedTransitions[target];
		if (fixed?.name) {
			try {
				await obs.setSceneTransitionOverride(
					sceneNames[target],
					fixed.name,
					fixed.durationMs,
				);
			} catch (error: unknown) {
				if (!alive()) return;
				abort(
					`${fixed.label}のトランジション「${fixed.name}」を設定できませんでした (${
						error instanceof Error ? error.message : String(error)
					})`,
				);
				return;
			}
			if (!alive()) return;
		}

		const [transition, levels] = await Promise.all([
			obs.getTransition(sceneNames[target]).catch((error: unknown) => {
				log.warn("Failed to get the current transition:", error);
				return null;
			}),
			Promise.all(allRamps.map((ramp) => fader.read(ramp.target))),
		]);
		if (!alive()) return;
		// 読めたものは今の位置から動かす
		allRamps.forEach((ramp, i) => {
			ramp.fromDb = levels[i] ?? ramp.fromDb;
		});
		if (target === "video") {
			// 動画が終わったら BGM をこの位置へ戻す
			const musicTarget = configRep.value?.sceneFade?.strips?.music?.target;
			const index = allRamps.findIndex((ramp) => ramp.target === musicTarget);
			const level = index >= 0 ? (levels[index] ?? null) : null;
			musicBeforeVideo = level !== null && level > -90 ? level : null;
		}
		const fadeConfig = configRep.value?.sceneFade;
		const curves = {
			fadeIn: fadeConfig?.fadeInCurve ?? "linear",
			fadeOut: fadeConfig?.fadeOutCurve ?? "linear",
		} as const;
		const standaloneMs = fadeConfig?.standaloneFadeMs ?? 2000;
		const fallbackMs = fadeConfig?.fallbackDurationMs ?? 500;
		durationMs = sameScene
			? fallbackMs
			: transitionMsOf(transition, fallbackMs);

		// ---- 1. 前: BGM を下げ切ってから切り替える ----
		// 動画は頭出ししておき、トランジションの間は最初のフレームを見せる
		if (target === "video") stopVideo();
		const beforeWarnings = await fader.run(plan.before, standaloneMs, curves);
		if (!alive()) return;
		if (beforeWarnings.length > 0) {
			abort(`シーンを切り替えていません。${beforeWarnings.join(" / ")}`);
			void removeTemporaryOverride(id);
			return;
		}

		// ---- 2. 中: シーンを切り替え、トランジションの間に A 卓 / B 卓を動かす ----
		// スティンガーの映像の終わりは OBS の通知で知る
		// (通知は切替の指示より後に来るので、指示の前に待ち始める)
		const transitionVideoEnd =
			transition?.stinger && !sameScene
				? obs.waitForTransitionVideoEnd(durationMs + VIDEO_END_GRACE_MS)
				: sleep(durationMs);
		try {
			if (target === "cameraA" || target === "cameraB") {
				await showCameraSource(obs, target);
			}
			if (!sameScene) await obs.setProgramScene(sceneNames[target]);
		} catch (error: unknown) {
			if (!alive()) return;
			abort(
				`OBS のシーン「${sceneNames[target]}」に切り替えられませんでした (${
					error instanceof Error ? error.message : String(error)
				})`,
			);
			void removeTemporaryOverride(id);
			// 画面は元のままなので、1 で動かしたフェーダー (下げた BGM など) を元に戻す
			void fader.run(
				plan.before.map((ramp) => ({
					...ramp,
					fromDb: ramp.toDb,
					toDb: ramp.fromDb,
				})),
				standaloneMs,
				curves,
			);
			return;
		}
		if (!alive()) return;
		startedAt = Date.now();
		// 動画から離れたら、覚えていた BGM の位置はこの切替で使い終わり
		if (leavingVideo) musicBeforeVideo = null;
		log.info(
			`${target}: scene "${sceneNames[target]}" by "${transition?.name ?? "?"}" (${durationMs}ms)`,
		);
		report("transition");
		const [transitionWarnings] = await Promise.all([
			fader.run(plan.transition, durationMs, curves),
			transitionVideoEnd,
		]);
		// トランジションが終わったので、幕間動画から戻るために付けた上書きはもう要らない
		void removeTemporaryOverride(id);
		if (!alive()) return;
		warnings.push(...transitionWarnings);

		// ---- 3. 後: トランジションが終わってから BGM を上げる / 動画を再生する ----
		report("after");
		// 動画から離れたときは、見えなくなってから止めて頭に戻す
		if (leavingVideo) stopVideo();
		const [afterWarnings, videoStarted] = await Promise.all([
			fader.run(plan.after, standaloneMs, curves),
			target === "video"
				? playVideo(alive).then((started) => {
						// 再生が終わったら自動でセットアップへ戻す
						if (started && alive()) awaitingVideoEnd = true;
						return started;
					})
				: true,
		]);
		if (!alive()) return;
		warnings.push(...afterWarnings);
		if (!videoStarted) warnings.push("幕間動画の再生を開始できませんでした");

		for (const warning of warnings) log.warn(`${target}: ${warning}`);
		report("idle");
	};

	const start = (target: SceneKey) => {
		void run(target).catch((error: unknown) => {
			log.error("Scene switch failed:", error);
		});
	};

	// ダッシュボードから再生した動画が最後まで流れたら、セットアップへ戻す。
	// 途中で止めたり、人が別の切替を始めたりしたときは何もしない
	videoRep.on("change", (video) => {
		if (!awaitingVideoEnd || !video) return;
		const ended =
			video.status === "pause" &&
			video.duration > 0 &&
			video.current >= video.duration - VIDEO_END_MARGIN_S;
		if (!ended) return;
		awaitingVideoEnd = false;
		if (currentSceneRep.value !== sceneNames.video) return;
		log.info("video: playback ended; returning to setup");
		start("setup");
	});

	nodecg.listenFor("scene:switch", start);
};
