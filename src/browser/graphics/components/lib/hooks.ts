import {Timer} from "../../../../nodecg/replicants";
import {useReplicant} from "../../../use-replicant";

// 配信全体の現在のゲーム。ゲーム画面の RTA は useStudioRun を使う
export const useCurrentRun = () => {
	const currentRun = useReplicant("current-run");
	return currentRun;
};

export const useSchedule = () => {
	const schedule = useReplicant("schedule");
	return schedule;
};

// タイマーは全スタジオ共通
export const useTimer = () => {
	const timer = useReplicant("timer");
	return timer;
};

/**
 * 走者の完走タイム。timer.results は current-run の走者の順に並ぶが、ゲーム画面の
 * 走者の順番はスタジオごとに変えられるので、順番ではなく走者の pk で探す。
 * 現在のゲームと違うゲームを準備しているスタジオでは、タイムを出さない。
 */
export const useRunnerResult = (
	runPk: number | undefined,
	runnerPk: number | undefined,
) => {
	const currentRun = useCurrentRun();
	const timer = useTimer();
	if (!currentRun || !timer || currentRun.pk !== runPk) {
		return undefined;
	}
	const index = currentRun.runners.findIndex(({pk}) => pk === runnerPk);
	return (timer.results[index] ?? undefined) as Timer | undefined;
};

// 最終ゲームの次 (閉幕) に進み、ゲーム表示を消している状態か (#768)。
export const useEnding = () => {
	return useReplicant("ending");
};
