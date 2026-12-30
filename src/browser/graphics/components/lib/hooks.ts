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
 * 走者の完走タイム。ゲーム画面の走者の順番はスタジオごとに変えられるので、
 * 順番ではなく走者の pk で探す。
 */
export const useRunnerResult = (runnerPk: number | undefined) => {
	const timer = useTimer();
	if (runnerPk === undefined) {
		return undefined;
	}
	return (
		timer?.results.find((result) => result?.runnerPk === runnerPk) ?? undefined
	);
};

// 最終ゲームの次 (閉幕) に進み、ゲーム表示を消している状態か (#768)。
export const useEnding = () => {
	return useReplicant("ending");
};
