/**
 * 個別ミックスの初期化で、誰のヘッドセットに何をどの音量で送るかを決める。
 * ダッシュボードの確認画面と、実際に書き込む extension が同じ計算を使う。
 */

import type {AudioAssignment} from "../../nodecg/generated/audio-assignment";
import type {AudioConfig} from "../../nodecg/generated/audio-config";
import type {Run} from "../../nodecg/replicants";
import {groupOfChannel} from "./channel-group";
import {
	DECKS,
	busOfSeat,
	crowdStrips,
	micOfSeat,
	seatsOfDeck,
} from "./personal-mix";

export type InitLevels = {
	selfDb: number;
	othersDb: number;
	gameDb: number;
	crowdDb: number;
};

export const DEFAULT_INIT_LEVELS: InitLevels = {
	// 自分の声は少しだけ返す
	selfDb: -20,
	othersDb: 0,
	gameDb: -10,
	// 会話やゲーム音の邪魔にならないよう控えめにする
	crowdDb: -20,
};

export const initLevelsOf = (
	config: AudioConfig | null | undefined,
): InitLevels => ({...DEFAULT_INIT_LEVELS, ...config?.personalMixInit});

// db がなければ、レベルは変えずに ON/OFF だけを変える
export type InitSend = {bus: number; strip: string; on: boolean; db?: number};

export type InitListener = {
	// 「走者1 名前」
	label: string;
	// ヘッドセットの番号 (1 始まり)
	headset: number;
	bus: number;
	// 聞こえるゲーム音の走者。割り当てられていなければ null
	gameOf: string | null;
};

export type InitPlan = {
	listeners: InitListener[];
	skipped: Array<{label: string; reason: string}>;
	sends: InitSend[];
};

type Person = {
	label: string;
	kind: "runner" | "commentator";
	index: number;
	mic: string | null;
};

const isStrip = (strip: string | null | undefined): strip is string =>
	Boolean(strip);

/**
 * - 声: 自分の声は小さめに、同じ卓のほかの人の声は聞こえるようにする
 * - ゲーム音: 走者は自分のゲーム音だけ、解説は走者1のゲーム音だけを聞こえるようにする。
 *   ほかの走者のゲーム音は、消音を解除すればすぐ聞けるよう、同じレベルにして OFF にする
 * - このゲームで使わない声・ゲーム音のチャンネルは OFF にする。前のゲームの設定が
 *   残っていると、席のタブレットに出ない音が聞こえてしまうため
 * - 会場の拍手: 全員に聞こえるようにする
 * - 名前から声・ゲーム音と分からないチャンネル (BGM やトークバックなど) には触らない
 * - 手持ちマイクの人は音を聞けないので、その人の分は設定しない
 */
export const planPersonalMixInit = ({
	config,
	slot,
	run,
	names,
}: {
	config: AudioConfig | null | undefined;
	slot: AudioAssignment["current"];
	run: Run | null | undefined;
	names: Record<string, string>;
}): InitPlan => {
	const plan: InitPlan = {listeners: [], skipped: [], sends: []};
	const deck = slot?.deck;
	if ((deck !== "A" && deck !== "B") || !run) return plan;

	const people: Person[] = [
		...run.runners.map((runner, index) => ({
			label: `走者${index + 1} ${runner.name}`,
			kind: "runner" as const,
			index,
			mic: slot?.runners[index] ?? null,
		})),
		...run.commentators.flatMap((commentator, index) =>
			commentator?.name
				? [
						{
							label: `解説${index + 1} ${commentator.name}`,
							kind: "commentator" as const,
							index,
							mic: slot?.commentators[index] ?? null,
						},
					]
				: [],
		),
	];
	const games = run.runners.map((_, index) => slot?.games[index] ?? null);

	const voiceStrips = people.map((p) => p.mic).filter(isStrip);
	const crowd = crowdStrips(config);
	const used = new Set([...voiceStrips, ...games.filter(isStrip), ...crowd]);
	const known = [
		...DECKS.flatMap((d) => {
			const preset = config?.decks?.[d];
			return [
				...(preset?.runners ?? []),
				...(preset?.commentators ?? []),
				...(preset?.games ?? []),
			];
		}),
		...Object.keys(names).filter((s) => groupOfChannel(names[s] ?? "")),
	];
	const unused = [...new Set(known)].filter((strip) => !used.has(strip));

	const levels = initLevelsOf(config);
	const sends = new Map<string, InitSend>();
	const add = (send: InitSend) => {
		const key = `${send.bus}|${send.strip}`;
		const other = sends.get(key);
		// 1 本のバスを 2 人で使っているときは、どちらかに必要な音を残し、大きいほうに合わせる
		if (other && other.on !== send.on) {
			if (send.on) sends.set(key, send);
			return;
		}
		if (other && (other.db ?? -Infinity) >= (send.db ?? -Infinity)) return;
		sends.set(key, send);
	};

	for (const person of people) {
		const {label, mic} = person;
		const skip = (reason: string) => plan.skipped.push({label, reason});
		if (mic === null) {
			skip("マイクが未割り当てです");
			continue;
		}
		const seat = seatsOfDeck(deck, config).find(
			(s) => micOfSeat(config, s) === mic,
		);
		if (!seat) {
			skip(`${deck}卓のヘッドセットではありません (${names[mic] || mic})`);
			continue;
		}
		const bus = busOfSeat(config, seat);
		if (bus === null) {
			skip(`ヘッドセット${seat.index + 1}のバスが設定されていません`);
			continue;
		}

		const gameIndex = person.kind === "runner" ? person.index : 0;
		const game = games[gameIndex] ?? null;
		for (const strip of voiceStrips) {
			const db = strip === mic ? levels.selfDb : levels.othersDb;
			add({bus, strip, on: true, db});
		}
		for (const strip of games.filter(isStrip)) {
			add({bus, strip, on: strip === game, db: levels.gameDb});
		}
		for (const strip of crowd) {
			add({bus, strip, on: true, db: levels.crowdDb});
		}
		for (const strip of unused) add({bus, strip, on: false});
		plan.listeners.push({
			label,
			headset: seat.index + 1,
			bus,
			gameOf: game === null ? null : (run.runners[gameIndex]?.name ?? null),
		});
	}
	plan.sends = [...sends.values()];
	return plan;
};
