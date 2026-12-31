/**
 * ゲームの情報。tracker から取り込んだ schedule に、手で編集した run-edits を重ねる。
 * extension とブラウザの両方から使う。
 */
import type {Run, RunEdits} from "../../nodecg/replicants";

export const applyRunEdits = (
	schedule: readonly Run[] | null | undefined,
	edits: RunEdits | null | undefined,
): Run[] =>
	(schedule ?? []).map((run) => {
		const edited = edits?.[run.pk];
		// 編集した後に tracker で順番が変わることがあるので、index は schedule に従う
		return edited ? {...edited, index: run.index} : run;
	});
