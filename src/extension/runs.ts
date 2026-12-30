import {klona as clone} from "klona/json";
import {applyRunEdits} from "./lib/runs";
import {listenWithError} from "./lib/listen";
import type {NodeCG} from "./nodecg";

/**
 * ゲームの情報を編集する。編集した内容は run-edits に持ち、schedule は書き換えない。
 * 配信の進行 (progress) もスタジオ (studio:<id>) も pk でゲームを指すだけなので、
 * 編集は全画面に反映される。
 */
export const runs = (nodecg: NodeCG) => {
	const scheduleRep = nodecg.Replicant("schedule");
	const editsRep = nodecg.Replicant("run-edits");

	const getRuns = () => applyRunEdits(scheduleRep.value, editsRep.value);

	const getRun = (pk: number | null | undefined) =>
		getRuns().find((run) => run.pk === pk);

	listenWithError(nodecg, "editRun", (run) => {
		if (!getRun(run.pk)) {
			throw new Error(`Run not found in schedule: ${run.pk}`);
		}
		editsRep.value = {...clone(editsRep.value), [run.pk]: run};
	});

	listenWithError(nodecg, "discardRunEdit", (pk) => {
		const edits = {...clone(editsRep.value)};
		delete edits[pk];
		editsRep.value = edits;
	});

	return {getRuns, getRun};
};

export type Runs = ReturnType<typeof runs>;
