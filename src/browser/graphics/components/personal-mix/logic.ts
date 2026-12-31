import {
	crowdStrips,
	isSeat,
	micOfSeat,
	runOfDeck,
	type Deck,
	type Seat,
} from "../../../../extension/lib/personal-mix";
import type {AudioAssignment} from "../../../../nodecg/generated/audio-assignment";
import type {AudioConfig} from "../../../../nodecg/generated/audio-config";
import type {Run} from "../../../../nodecg/replicants";

export type SourceKind = "runner" | "commentator" | "game" | "crowd";
export type Source = {
	kind: SourceKind;
	index: number;
	name: string;
	// 会場の拍手だけは L と R の 2 つ。割り当てられていなければ空
	strips: string[];
};

export type DeckState = {
	which: "current" | "next";
	run: Run;
	sources: Source[];
};

const toList = (strip: string | null | undefined) => (strip ? [strip] : []);

/** その卓で準備・プレイしているゲームと、聞ける音の一覧。なければ null */
export const deckStateOf = (
	deck: Deck,
	config: AudioConfig | null,
	assignment: AudioAssignment | null,
	currentRun: Run | null,
	nextRun: Run | null,
): DeckState | null => {
	const which = runOfDeck(assignment, deck);
	const slot = which && assignment?.[which];
	const run = which === "current" ? currentRun : nextRun;
	if (!which || !slot || !run) return null;
	const crowd = crowdStrips(config);
	const sources: Source[] = [
		...run.runners.map((runner, index) => ({
			kind: "runner" as const,
			index,
			name: runner.name,
			strips: toList(slot.runners[index]),
		})),
		...run.commentators.flatMap((commentator, index) =>
			commentator?.name
				? [
						{
							kind: "commentator" as const,
							index,
							name: commentator.name,
							strips: toList(slot.commentators[index]),
						},
					]
				: [],
		),
		...run.runners.map((runner, index) => ({
			kind: "game" as const,
			index,
			name: runner.name,
			strips: toList(slot.games[index]),
		})),
		...(crowd.length > 0
			? [{kind: "crowd" as const, index: 0, name: "会場の拍手", strips: crowd}]
			: []),
	];
	return {which, run, sources};
};

/**
 * その席に座っている人。ヘッドセットのマイクを割り当てられている人とする。
 * 走者の並び順と席順が違うときも、解説がヘッドセットを使うときも、配信卓でマイクを
 * 選び直していれば正しく出る。
 */
export const personAtSeat = (
	seat: Seat,
	config: AudioConfig | null,
	sources: Source[],
): Source | null => {
	const mic = micOfSeat(config, seat);
	if (mic === null) return null;
	return (
		sources.find(
			(s) =>
				(s.kind === "runner" || s.kind === "commentator") &&
				s.strips.includes(mic),
		) ?? null
	);
};

export const seatLabel = ({index}: Seat) => `ヘッドセット${index + 1}`;

/** 「走者1」「解説2」 */
export const roleLabel = ({kind, index}: Source) =>
	`${kind === "commentator" ? "解説" : "走者"}${index + 1}`;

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
