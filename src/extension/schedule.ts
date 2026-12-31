import {NodeCG} from "./nodecg";
import type {Runs} from "./runs";

/** 配信の進行。現在のゲームを pk で持つ。次のゲームは schedule の順番で決まる */
export const schedule = (nodecg: NodeCG, {getRuns}: Runs) => {
	const scheduleRep = nodecg.Replicant("schedule");
	const timerRep = nodecg.Replicant("timer");
	const progressRep = nodecg.Replicant("progress");

	const isTimerRunning = () => timerRep.value?.timerState === "Running";

	const setCurrentRun = (pk: number | undefined) => {
		if (isTimerRunning() || !getRuns().some((run) => run.pk === pk)) {
			return;
		}
		// 実在の run を選び直したので閉幕表示は解除する。
		progressRep.value = {currentRunPk: pk ?? null, ending: false};
	};

	const getCurrentIndex = () =>
		getRuns().findIndex((run) => run.pk === progressRep.value?.currentRunPk);

	const seekToNextRun = () => {
		if (isTimerRunning() || !progressRep.value) {
			return;
		}
		const index = getCurrentIndex();
		if (index < 0) {
			nodecg.log.warn("[nextRun] current run is not in the schedule");
			return;
		}
		const next = getRuns()[index + 1];
		if (next) {
			setCurrentRun(next.pk);
		} else {
			// 最後のゲームで「次へ」→ 閉幕表示へ。現在のゲームは最後のゲームのまま
			// 保持し、ending フラグでグラフィクスのゲーム表示を消す (#768)。
			progressRep.value.ending = true;
		}
	};

	const seekToPreviousRun = () => {
		if (isTimerRunning() || !progressRep.value) {
			return;
		}
		// 閉幕表示中なら、「前へ」で表示を元 (最後のゲーム) に戻すだけ。
		if (progressRep.value.ending) {
			progressRep.value.ending = false;
			return;
		}
		const index = getCurrentIndex();
		if (index < 0) {
			nodecg.log.warn("[previousRun] current run is not in the schedule");
			return;
		}
		setCurrentRun(getRuns()[index - 1]?.pk);
	};

	nodecg.listenFor("nextRun", (_, cb) => {
		seekToNextRun();
		if (cb && !cb.handled) {
			cb(null);
		}
	});

	nodecg.listenFor("previousRun", (_, cb) => {
		seekToPreviousRun();
		if (cb && !cb.handled) {
			cb(null);
		}
	});

	nodecg.listenFor("setCurrentRun", (pk, cb) => {
		setCurrentRun(pk);
		if (cb && !cb.handled) {
			cb(null);
		}
	});

	// まだ現在のゲームがなければ、最初のゲームにする
	scheduleRep.on("change", (newVal) => {
		const first = newVal?.[0];
		if (first && progressRep.value?.currentRunPk == null) {
			progressRep.value = {currentRunPk: first.pk, ending: false};
		}
	});
};
