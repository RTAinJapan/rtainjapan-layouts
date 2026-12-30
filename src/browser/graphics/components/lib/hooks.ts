import {useReplicant} from "../../../use-replicant";

// タイマーは全スタジオ共通
export const useTimer = () => {
	const timer = useReplicant("timer");
	return timer;
};

/** 走者の完走タイム */
export const useRunnerResult = (runnerPk: number | undefined) =>
	useTimer()?.results[runnerPk ?? ""];
