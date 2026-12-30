import {useReplicant} from "../../../use-replicant";

// 待機画面に「次のゲーム」として出す RTA。ゲーム画面の RTA は useStudioRun を使う
export const useCurrentRun = () => {
	const currentRun = useReplicant("current-run");
	return currentRun;
};

export const useSchedule = () => {
	const schedule = useReplicant("schedule");
	return schedule;
};

// 最終ゲームの次 (閉幕) に進み、ゲーム表示を消している状態か (#768)。
export const useEnding = () => {
	return useReplicant("ending");
};
