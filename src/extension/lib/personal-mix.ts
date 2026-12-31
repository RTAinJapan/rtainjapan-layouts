/**
 * 席ごとの個別ミックス (席のタブレットから、その席のヘッドセットに送る音量を変える機能) で、
 * extension とタブレットの画面が共有する決まりごと。
 *
 * 卓にはヘッドセットが 4 つ、手持ちマイクが 2 本までつながる。音を聞けるのはヘッドセット
 * だけなので、席はヘッドセットごとに「A卓のヘッドセット1」のように表す。走者も解説も座る。
 * current / next には結び付けない。その卓でいまどちらのゲームを準備・プレイしているかは
 * audio-assignment の deck から求める。
 */

import type {AudioAssignment} from "../../nodecg/generated/audio-assignment";
import type {AudioConfig} from "../../nodecg/generated/audio-config";

export type Deck = "A" | "B";
// index はヘッドセットの番号 (0 始まり)
export type Seat = {deck: Deck; index: number};

export const DECKS: Deck[] = ["A", "B"];

export const isSeat = (value: unknown): value is Seat => {
	if (typeof value !== "object" || value === null) return false;
	const {deck, index} = value as Record<string, unknown>;
	return (
		(deck === "A" || deck === "B") &&
		Number.isInteger(index) &&
		(index as number) >= 0
	);
};

/** ヘッドセットのマイク。卓プリセットの走者の欄に、ヘッドセットの順に入っている */
export const micOfSeat = (
	config: AudioConfig | null | undefined,
	{deck, index}: Seat,
): string | null => config?.decks?.[deck]?.runners[index] ?? null;

/** ヘッドセットに送るバス。設定されていなければ null */
export const busOfSeat = (
	config: AudioConfig | null | undefined,
	{deck, index}: Seat,
): number | null => config?.decks?.[deck]?.headsetBuses?.[index] ?? null;

/** 卓のヘッドセットの席 */
export const seatsOfDeck = (
	deck: Deck,
	config: AudioConfig | null | undefined,
): Seat[] =>
	(config?.decks?.[deck]?.runners ?? []).map((_, index) => ({deck, index}));

/**
 * その卓でいま使うのが、現在のゲームと次のゲームのどちらか。どちらでもなければ null。
 * 同じ卓が続くときは、現在のゲームが終わるまで現在のほうを使う。
 */
export const runOfDeck = (
	assignment: AudioAssignment | null | undefined,
	deck: Deck,
): "current" | "next" | null => {
	if (assignment?.current?.deck === deck) return "current";
	if (assignment?.next?.deck === deck) return "next";
	return null;
};

/** 会場の拍手 (L, R)。両卓で共通 */
export const crowdStrips = (config: AudioConfig | null | undefined): string[] =>
	config?.crowdStrips ?? [];

/**
 * その卓の席で音量を変えられるストリップ (重複なし)。
 * ゲームに割り当てられているものと、会場の拍手。ゲームがなければ空
 */
export const stripsOfDeck = (
	config: AudioConfig | null | undefined,
	assignment: AudioAssignment | null | undefined,
	deck: Deck,
): string[] => {
	const which = runOfDeck(assignment, deck);
	const slot = which && assignment?.[which];
	if (!slot) return [];
	const strips = [
		...slot.runners,
		...slot.commentators,
		...slot.games,
		...crowdStrips(config),
	];
	return [...new Set(strips.filter((s): s is string => s !== null))];
};
