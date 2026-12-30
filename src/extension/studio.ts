import path from "path";
import {LAYOUTS} from "./lib/layouts";
import {listenWithError} from "./lib/listen";
import {getStudios} from "./lib/studios";
import type {NodeCG} from "./nodecg";
import type {Runs} from "./runs";
import type {Run, Studio} from "../nodecg/replicants";

// スタジオごとに名前の違う replicant を作るので、スキーマの場所を明示する
// (既定では replicant 名と同じ名前のファイルが使われる)。
const SCHEMA_PATH = path.join(__dirname, "..", "schemas", "studio.json");

/** config のスタジオごとに `studio:<id>` を宣言する。ほかの処理より先に呼ぶ */
export const declareStudios = (nodecg: NodeCG) =>
	getStudios(nodecg.bundleConfig).map((studio) => ({
		...studio,
		rep: nodecg.Replicant(`studio:${studio.id}`, {schemaPath: SCHEMA_PATH}),
	}));

export type Studios = ReturnType<typeof declareStudios>;

/**
 * スタジオのゲーム画面の中身 (レイアウト・出すゲーム・マイク割り当て) を操作する。
 * ゲームの情報は全体で共通なので、ここでは pk だけを持つ (runs.ts)。
 * タイマーは全スタジオ共通で、timekeeping.ts が扱う。
 *
 * replicant への書き込みはすべて extension で行う。ダッシュボードから replicant 全体を
 * 書き戻すと、同時に操作している別の人の変更が失われるため。
 */
export const studio = (nodecg: NodeCG, studios: Studios, {getRun}: Runs) => {
	const configRep = nodecg.Replicant("audio-config");

	const getValue = (id: string) => {
		const value = studios.find((s) => s.id === id)?.rep.value;
		if (!value) {
			throw new Error(`Unknown studio: ${id}`);
		}
		return value;
	};

	// このスタジオのプリセットを、RTA の人数に合わせた割り当てにする
	const presetAudio = (id: string, run: Run): Studio["audio"] => {
		const preset = configRep.value?.decks?.[id];
		return {
			runners: run.runners.map((_, i) => preset?.runners[i] ?? null),
			commentators: run.commentators.map(
				(_, i) => preset?.commentators[i] ?? null,
			),
			games: run.runners.map((_, i) => preset?.games[i] ?? null),
		};
	};

	listenWithError(nodecg, "studio:loadRun", ({studio: id, runPk}) => {
		const value = getValue(id);
		const run = getRun(runPk);
		if (!run) {
			throw new Error(`Run not found in schedule: ${runPk}`);
		}
		value.runPk = run.pk;
		value.audio = presetAudio(id, run);
	});

	listenWithError(nodecg, "studio:setLayout", ({studio: id, layout}) => {
		if (!LAYOUTS.includes(layout)) {
			throw new Error(`Unknown layout: ${layout}`);
		}
		getValue(id).layout = layout;
	});

	listenWithError(nodecg, "studio:setAudio", ({studio: id, audio}) => {
		getValue(id).audio = audio;
	});

	listenWithError(nodecg, "studio:applyAudioPreset", ({studio: id}) => {
		const value = getValue(id);
		const run = getRun(value.runPk);
		if (run) {
			value.audio = presetAudio(id, run);
		}
	});
};
