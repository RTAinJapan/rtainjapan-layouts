import {useMemo} from "react";
import {applyRunEdits} from "../extension/lib/runs";
import {useReplicant} from "./use-replicant";

/** 全ゲームの一覧。手で編集した内容を反映したもの */
export const useRuns = () => {
	const schedule = useReplicant("schedule");
	const edits = useReplicant("run-edits");
	return useMemo(
		() => (schedule && edits ? applyRunEdits(schedule, edits) : null),
		[schedule, edits],
	);
};

/** 配信全体の現在のゲームと次のゲーム。スタジオのゲーム画面の RTA は useStudioRun を使う */
export const useProgress = () => {
	const runs = useRuns();
	const progress = useReplicant("progress");
	const index = runs?.findIndex(({pk}) => pk === progress?.currentRunPk) ?? -1;
	return {
		currentRun: index < 0 ? undefined : runs?.[index],
		nextRun: index < 0 ? undefined : runs?.[index + 1],
		// 最終ゲームの次 (閉幕) に進み、ゲーム表示を消している状態か (#768)
		ending: progress?.ending ?? false,
	};
};
