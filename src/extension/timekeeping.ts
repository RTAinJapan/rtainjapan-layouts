import {setInterval, clearInterval} from "node:timers";
import {increment, newTimer, parseSeconds, setSeconds} from "./lib/timer";
import {NodeCG} from "./nodecg";
import type {Studios} from "./studio";

const TRY_TICK_INTERVAL = 10;

/** スタジオ 1 つ分のタイマー */
const createTimekeeper = (
	nodecg: NodeCG,
	studioRep: Studios[number]["rep"],
) => {
	const checklistRep = nodecg.Replicant("checklist");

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
		if (!studioRep.value) {
			return;
		}
		if (Date.now() - lastIncrement > 1000) {
			lastIncrement += 1000;
			increment(studioRep.value.timer);
		}
	};

	/**
	 * Starts the timer.
	 * @param force - Forces the timer to start again, even if already running.
	 */
	const start = (force = false) => {
		if (!studioRep.value) {
			return;
		}
		// Don't start if checklist is not completed
		if (
			!checklistRep.value ||
			checklistRep.value.some(
				(item) => !studioRep.value?.run?.completedChecklist.includes(item.pk),
			)
		) {
			return;
		}

		// Don't start the time if it's already running
		if (!force && studioRep.value.timer.timerState === "Running") {
			return;
		}

		clearInterval(tickInterval);
		studioRep.value.timer.timerState = "Running";
		lastIncrement = Date.now();
		tickInterval = setInterval(tryTick, TRY_TICK_INTERVAL);
	};

	/**
	 * Stops the timer.
	 */
	const stop = () => {
		if (!studioRep.value) {
			return;
		}
		clearInterval(tickInterval);
		studioRep.value.timer.timerState = "Stopped";
	};

	/**
	 * Stops and resets the timer, and clears the timer and results.
	 */
	const reset = () => {
		if (!studioRep.value) {
			return;
		}
		stop();
		setSeconds(studioRep.value.timer, 0);
		studioRep.value.timer.results = [null, null, null, null];
	};

	/**
	 * Re-calculates the podium place for all runners.
	 */
	const recalcPlaces = () => {
		if (!studioRep.value || !studioRep.value.run) {
			return;
		}
		const finishedResults = studioRep.value.timer.results
			.filter((result) => {
				if (result) {
					result.place = 0;
					return !result.forfeit;
				}
				return false;
			})
			.sort((a, b) => {
				if (!a) {
					return -1;
				}
				if (!b) {
					return 1;
				}
				return a["raw"] - b["raw"];
			});
		finishedResults.forEach((r, index) => {
			if (!r) {
				return;
			}
			r.place = index + 1;
		});

		if (studioRep.value.run.runners === undefined) {
			return;
		}

		// 全ての走者のresultが入ってるかをチェックし、入ってたらマスタータイマーを止める
		// 名前が入ってない走者は無視する
		const allRunnersFinished = studioRep.value.run.runners.every(
			(runner, index) =>
				Boolean(!runner.name || studioRep.value?.timer.results[index]),
		);
		const onSlotRunnersAreFinished = studioRep.value.timer.results.every(
			(result) => result !== null,
		);
		if (allRunnersFinished || onSlotRunnersAreFinished) {
			stop();
			studioRep.value.timer.timerState = "Finished";
		}
	};

	/**
	 * Marks a runner as complete.
	 * @param data.index - The runner to modify.
	 * @param data.forfeit - Whether or not the runner forfeit.
	 */
	const completeRunner = (data: {index: number; forfeit: boolean}) => {
		if (!studioRep.value) {
			return;
		}
		if (!studioRep.value.timer.results[data.index]) {
			studioRep.value.timer.results[data.index] = newTimer(
				studioRep.value.timer.raw,
			);
		}
		const result = studioRep.value.timer.results[data.index];
		if (result) {
			result["forfeit"] = data.forfeit;
			recalcPlaces();
		}
	};

	/**
	 * Marks a runner as still running.
	 * @param index - The runner to modify.
	 */
	const resumeRunner = (index: number) => {
		if (!studioRep.value) {
			return;
		}
		studioRep.value.timer.results[index] = null;
		recalcPlaces();
		if (studioRep.value.timer.timerState !== "Finished") {
			return;
		}
		const missedSeconds = Math.round(
			(Date.now() - studioRep.value.timer.timestamp) / 1000,
		);
		setSeconds(
			studioRep.value.timer,
			studioRep.value.timer.raw + missedSeconds,
		);
		start();
	};

	/**
	 * Edits the final time of a results.
	 * @param index - The runner to modify time of.
	 * @param newTime - A hh:mm:ss/mm:ss formatted new time.
	 */
	const editTime = ({
		index,
		newTime,
	}: {
		index: number | "master";
		newTime: string;
	}) => {
		if (!studioRep.value || !studioRep.value.run) {
			return;
		}
		if (!newTime) {
			return;
		}

		const newSeconds = parseSeconds(newTime);
		if (isNaN(newSeconds)) {
			return;
		}

		if (index === "master") {
			setSeconds(studioRep.value.timer, newSeconds);
			return;
		}
		const result = studioRep.value.timer.results[index];
		if (!result) {
			return;
		}
		setSeconds(result, newSeconds);
		recalcPlaces();
		if (
			studioRep.value.run.runners &&
			studioRep.value.run.runners.length === 1
		) {
			setSeconds(studioRep.value.timer, newSeconds);
		}
	};

	// If the timer was running when NodeCG was shut down last time,
	// resume the timer according to how long it has been since the shutdown time.
	if (studioRep.value?.timer.timerState === "Running") {
		const missedSeconds = Math.round(
			(Date.now() - studioRep.value.timer.timestamp) / 1000,
		);
		setSeconds(
			studioRep.value.timer,
			studioRep.value.timer.raw + missedSeconds,
		);
		start(true);
	}

	return {start, stop, reset, completeRunner, resumeRunner, editTime};
};

export const timekeeping = (nodecg: NodeCG, studios: Studios) => {
	const timekeepers = new Map(
		studios.map(({id, rep}) => [id, createTimekeeper(nodecg, rep)]),
	);

	nodecg.listenFor("startTimer", ({studio}) => {
		timekeepers.get(studio)?.start();
	});
	nodecg.listenFor("stopTimer", ({studio}) => {
		timekeepers.get(studio)?.stop();
	});
	nodecg.listenFor("resetTimer", ({studio}) => {
		timekeepers.get(studio)?.reset();
	});
	nodecg.listenFor("completeRunner", ({studio, ...data}) => {
		timekeepers.get(studio)?.completeRunner(data);
	});
	nodecg.listenFor("resumeRunner", ({studio, index}) => {
		timekeepers.get(studio)?.resumeRunner(index);
	});
	nodecg.listenFor("editTime", ({studio, ...data}) => {
		timekeepers.get(studio)?.editTime(data);
	});
};
