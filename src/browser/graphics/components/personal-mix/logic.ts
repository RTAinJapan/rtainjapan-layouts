import {
	isSeat,
	micOfSeat,
	runOfDeck,
	type Deck,
	type Seat,
	type SeatKind,
} from "../../../../extension/lib/personal-mix";
import type {AudioAssignment} from "../../../../nodecg/generated/audio-assignment";
import type {AudioConfig} from "../../../../nodecg/generated/audio-config";
import type {Run} from "../../../../nodecg/replicants";

export type SourceKind = "runner" | "commentator" | "game";
export type Source = {
	kind: SourceKind;
	index: number;
	name: string;
	// 割り当てられていなければ null
	strip: string | null;
};

export type DeckState = {
	which: "current" | "next";
	run: Run;
	sources: Source[];
};

/** その卓で準備・プレイしているゲームと、聞ける音の一覧。なければ null */
export const deckStateOf = (
	deck: Deck,
	assignment: AudioAssignment | null,
	currentRun: Run | null,
	nextRun: Run | null,
): DeckState | null => {
	const which = runOfDeck(assignment, deck);
	const slot = which && assignment?.[which];
	const run = which === "current" ? currentRun : nextRun;
	if (!which || !slot || !run) return null;
	const sources: Source[] = [
		...run.runners.map((runner, index) => ({
			kind: "runner" as const,
			index,
			name: runner.name,
			strip: slot.runners[index] ?? null,
		})),
		...run.commentators.flatMap((commentator, index) =>
			commentator?.name
				? [
						{
							kind: "commentator" as const,
							index,
							name: commentator.name,
							strip: slot.commentators[index] ?? null,
						},
					]
				: [],
		),
		...run.runners.map((runner, index) => ({
			kind: "game" as const,
			index,
			name: runner.name,
			strip: slot.games[index] ?? null,
		})),
	];
	return {which, run, sources};
};

/**
 * その席に座っている人。席に備え付けのマイクを割り当てられている人とする。
 * 走者の並び順と席順が違うときも、配信卓でマイクを選び直していれば正しく出る。
 */
export const personAtSeat = (
	seat: Seat,
	config: AudioConfig | null,
	sources: Source[],
): Source | null => {
	const mic = micOfSeat(config, seat);
	if (mic === null) return null;
	return sources.find((s) => s.kind !== "game" && s.strip === mic) ?? null;
};

export const seatLabel = ({kind, index}: Seat) =>
	`${kind === "runner" ? "走者" : "解説"}${index + 1}`;

/** 卓プリセットにある席。マイクとバスの多いほうに合わせる */
export const seatsOfDeck = (deck: Deck, config: AudioConfig | null): Seat[] => {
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

const STORAGE_KEY = "rtainjapan-layouts:personal-mix-seat";

export const loadSeat = (): Seat | null => {
	try {
		const seat: unknown = JSON.parse(
			window.localStorage.getItem(STORAGE_KEY) ?? "null",
		);
		return isSeat(seat) ? seat : null;
	} catch {
		return null;
	}
};

export const saveSeat = (seat: Seat) => {
	try {
		window.localStorage.setItem(STORAGE_KEY, JSON.stringify(seat));
	} catch {
		// 保存できなくても、開いている間は使える
	}
};
