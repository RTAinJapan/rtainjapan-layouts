import {klona as clone} from "klona/json";
import {setInterval, clearInterval} from "node:timers";
import {increment, newTimer, parseSeconds, setSeconds} from "./lib/timer";
import {NodeCG} from "./nodecg";
import type {Runs} from "./runs";

const TRY_TICK_INTERVAL = 10;

const getDefaultTimer = () => newTimer(0);

export const timekeeping = (nodecg: NodeCG, {getRun}: Runs) => {
	const checklistRep = nodecg.Replicant("checklist");
	const checklistProgressRep = nodecg.Replicant("checklist-progress");
	const progressRep = nodecg.Replicant("progress");
	const timerRep = nodecg.Replicant("timer", {
		defaultValue: getDefaultTimer(),
	});

	const getCurrentRun = () => getRun(progressRep.value?.currentRunPk);

	/**
	 * The UNIX time when the timer incremented last time
	 */
	let lastIncrement = 0;
	/**
	 * Keeps the timeout object
	 */
	let tickInterval: NodeJS.Timeout;

	/**
	 * Increments the timer by one second if at least one second
	 * has passed since the last incerement.
	 * If it does, increament lastIncerement for 1000.
	 * Executing this function makes the timer very accurate to UNIX time,
	 * and can be easily extended to millisecond timer.
	 */
	const tryTick = () => {
		if (!timerRep.value) {
			return;
		}
		if (Date.now() - lastIncrement > 1000) {
			lastIncrement += 1000;
			increment(timerRep.value);
		}
	};

	/**
	 * Starts the timer.
	 * @param force - Forces the timer to start again, even if already running.
	 */
	const start = (force = false) => {
		if (!timerRep.value) {
			return;
		}
		// Don't start if checklist is not completed
		const completed =
			checklistProgressRep.value?.[progressRep.value?.currentRunPk ?? ""] ?? [];
		if (
			!checklistRep.value ||
			checklistRep.value.some((item) => !completed.includes(item.pk))
		) {
			return;
		}

		// Don't start the time if it's already running
		if (!force && timerRep.value.timerState === "Running") {
			return;
		}

		clearInterval(tickInterval);
		timerRep.value.timerState = "Running";
		lastIncrement = Date.now();
		tickInterval = setInterval(tryTick, TRY_TICK_INTERVAL);
	};

	/**
	 * Stops the timer.
	 */
	const stop = () => {
		if (!timerRep.value) {
			return;
		}
		clearInterval(tickInterval);
		timerRep.value.timerState = "Stopped";
	};

	/**
	 * Stops and resets the timer, and clears the timer and results.
	 */
	const reset = () => {
		if (!timerRep.value) {
			return;
		}
		stop();
		setSeconds(timerRep.value, 0);
		timerRep.value.results = {};
	};

	/**
	 * Re-calculates the podium place for all runners.
	 */
	const recalcPlaces = () => {
		const currentRun = getCurrentRun();
		if (!timerRep.value || !currentRun) {
			return;
		}
		const {results} = timerRep.value;
		Object.values(results)
			.filter((result) => {
				result.place = 0;
				return !result.forfeit;
			})
			.sort((a, b) => a.raw - b.raw)
			.forEach((result, index) => {
				result.place = index + 1;
			});

		// 全ての走者のresultが入ってるかをチェックし、入ってたらマスタータイマーを止める
		// 名前が入ってない走者と、ダッシュボードで操作できない5人目以降は無視する
		const allRunnersFinished = currentRun.runners
			.slice(0, 4)
			.every((runner) => !runner.name || results[runner.pk]);
		if (allRunnersFinished) {
			stop();
			timerRep.value.timerState = "Finished";
		}
	};

	/**
	 * Marks a runner as complete.
	 * @param data.runnerPk - The runner to modify.
	 * @param data.forfeit - Whether or not the runner forfeit.
	 */
	const completeRunner = (data: {runnerPk: number; forfeit: boolean}) => {
		if (!timerRep.value) {
			return;
		}
		const {results: _, ...time} = newTimer(timerRep.value.raw);
		timerRep.value.results = {
			...clone(timerRep.value.results),
			[data.runnerPk]: {
				...clone(timerRep.value.results[data.runnerPk] ?? time),
				forfeit: data.forfeit,
			},
		};
		recalcPlaces();
	};

	/**
	 * Marks a runner as still running.
	 * @param runnerPk - The runner to modify.
	 */
	const resumeRunner = (runnerPk: number) => {
		if (!timerRep.value?.results[runnerPk]) {
			return;
		}
		const results = clone(timerRep.value.results);
		delete results[runnerPk];
		timerRep.value.results = results;
		recalcPlaces();
		if (timerRep.value.timerState !== "Finished") {
			return;
		}
		const missedSeconds = Math.round(
			(Date.now() - timerRep.value.timestamp) / 1000,
		);
		setSeconds(timerRep.value, timerRep.value.raw + missedSeconds);
		start();
	};

	/**
	 * Edits the final time of a results.
	 * @param runnerPk - The runner to modify time of.
	 * @param newTime - A hh:mm:ss/mm:ss formatted new time.
	 */
	const editTime = ({
		runnerPk,
		newTime,
	}: {
		runnerPk: number | "master";
		newTime: string;
	}) => {
		const currentRun = getCurrentRun();
		if (!timerRep.value || !currentRun) {
			return;
		}
		if (!newTime) {
			return;
		}

		const newSeconds = parseSeconds(newTime);
		if (isNaN(newSeconds)) {
			return;
		}

		if (runnerPk === "master") {
			setSeconds(timerRep.value, newSeconds);
			return;
		}
		const result = timerRep.value.results[runnerPk];
		if (!result) {
			return;
		}
		setSeconds(result, newSeconds);
		recalcPlaces();
		if (currentRun.runners.length === 1) {
			setSeconds(timerRep.value, newSeconds);
		}
	};

	// If the timer was running when NodeCG was shut down last time,
	// resume the timer according to how long it has been since the shutdown time.
	if (timerRep.value && timerRep.value.timerState === "Running") {
		const missedSeconds = Math.round(
			(Date.now() - timerRep.value.timestamp) / 1000,
		);
		setSeconds(timerRep.value, timerRep.value.raw + missedSeconds);
		start(true);
	}

	nodecg.listenFor("startTimer", start);
	nodecg.listenFor("stopTimer", stop);
	nodecg.listenFor("resetTimer", reset);
	nodecg.listenFor("completeRunner", completeRunner);
	nodecg.listenFor("resumeRunner", resumeRunner);
	nodecg.listenFor("editTime", editTime);
};
