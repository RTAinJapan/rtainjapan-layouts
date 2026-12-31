/**
 * 席ごとの個別ミックス (席のタブレットから、その席のヘッドホンに送る音量を変える機能) で、
 * extension とタブレットの画面が共有する決まりごと。
 *
 * 席は「A卓の走者1」のように卓と位置で表し、current / next には結び付けない。
 * その卓でいまどちらのゲームを準備・プレイしているかは audio-assignment の deck から求める。
 */

import type {AudioAssignment} from "../../nodecg/generated/audio-assignment";
import type {AudioConfig} from "../../nodecg/generated/audio-config";

export type Deck = "A" | "B";
export type SeatKind = "runner" | "commentator";
// index は卓プリセットの並び (0 始まり)
export type Seat = {deck: Deck; kind: SeatKind; index: number};

export const DECKS: Deck[] = ["A", "B"];

export const isSeat = (value: unknown): value is Seat => {
	if (typeof value !== "object" || value === null) return false;
	const {deck, kind, index} = value as Record<string, unknown>;
	return (
		(deck === "A" || deck === "B") &&
		(kind === "runner" || kind === "commentator") &&
		Number.isInteger(index) &&
		(index as number) >= 0
	);
};

/** 卓プリセットにある席。マイクとバスの多いほうに合わせる */
export const seatsOfDeck = (
	deck: Deck,
	config: AudioConfig | null | undefined,
): Seat[] => {
	const preset = config?.decks?.[deck];
	const seats = (kind: SeatKind, ...lists: Array<unknown[] | undefined>) =>
		Array.from(
			{length: Math.max(...lists.map((list) => list?.length ?? 0))},
			(_, index): Seat => ({deck, kind, index}),
		);
	return [
		...seats("runner", preset?.runners, preset?.runnerBuses),
		...seats("commentator", preset?.commentators, preset?.commentatorBuses),
	];
};

/** 席のヘッドホンに送るバス。設定されていなければ null */
export const busOfSeat = (
	config: AudioConfig | null | undefined,
	{deck, kind, index}: Seat,
): number | null => {
	const preset = config?.decks?.[deck];
	const buses =
		kind === "runner" ? preset?.runnerBuses : preset?.commentatorBuses;
	return buses?.[index] ?? null;
};

/** 席に備え付けのマイク (卓プリセットのストリップ) */
export const micOfSeat = (
	config: AudioConfig | null | undefined,
	{deck, kind, index}: Seat,
): string | null => {
	const preset = config?.decks?.[deck];
	const mics = kind === "runner" ? preset?.runners : preset?.commentators;
	return mics?.[index] ?? null;
};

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

/** その卓のゲームに割り当てられているストリップ (重複なし) */
export const stripsOfDeck = (
	assignment: AudioAssignment | null | undefined,
	deck: Deck,
): string[] => {
	const which = runOfDeck(assignment, deck);
	const slot = which && assignment?.[which];
	if (!slot) return [];
	const strips = [...slot.runners, ...slot.commentators, ...slot.games];
	return [...new Set(strips.filter((s): s is string => s !== null))];
};
