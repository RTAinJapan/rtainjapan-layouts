import path from "path";
import {klona as clone} from "klona/json";
import {LAYOUTS} from "./lib/layouts";
import {getStudios} from "./lib/studios";
import type {NodeCG} from "./nodecg";
import type {MessageMap} from "../nodecg/messages";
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
 * スタジオのゲーム画面の中身 (レイアウト・RTA・マイク割り当て) を操作する。
 * タイマーは全スタジオ共通で、timekeeping.ts が扱う。
 *
 * replicant への書き込みはすべて extension で行う。ダッシュボードから replicant 全体を
 * 書き戻すと、同時に操作している別の人の変更が失われるため。
 */
export const studio = (nodecg: NodeCG, studios: Studios) => {
	const scheduleRep = nodecg.Replicant("schedule");
	const currentRunRep = nodecg.Replicant("current-run");
	const nextRunRep = nodecg.Replicant("next-run");
	const configRep = nodecg.Replicant("audio-config");

	const getValue = (id: string) => {
		const value = studios.find((s) => s.id === id)?.rep.value;
		if (!value) {
			throw new Error(`Unknown studio: ${id}`);
		}
		return value;
	};

	const findRun = (pk: number | undefined) => {
		const run = scheduleRep.value?.find((r) => r.pk === pk);
		if (!run) {
			throw new Error(`Run not found in schedule: ${pk}`);
		}
		return clone(run);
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

	// タイマーを操作する配信担当ダッシュボードとゲーム画面で走者の順番が揃うよう、
	// 現在 / 次のゲームの順番を、そのゲームを読み込んでいるスタジオに合わせる。
	// 複数のスタジオが同じゲームを読み込んでいたら、config で先に書いたスタジオに合わせる
	const syncRunnerOrder = () => {
		for (const targetRep of [currentRunRep, nextRunRep]) {
			const target = targetRep.value;
			const source = studios.find(
				({rep}) => target && rep.value?.run?.pk === target.pk,
			)?.rep.value?.run;
			if (!target || !source) {
				continue;
			}
			const order = source.runners.map(({pk}) => pk);
			const rank = (pk: number) => {
				const index = order.indexOf(pk);
				return index < 0 ? order.length : index;
			};
			const sorted = [...target.runners].sort(
				(a, b) => rank(a.pk) - rank(b.pk),
			);
			if (sorted.some(({pk}, i) => pk !== target.runners[i]?.pk)) {
				target.runners = clone(sorted);
			}
		}
	};
	for (const {rep} of studios) {
		rep.on("change", syncRunnerOrder);
	}
	currentRunRep.on("change", syncRunnerOrder);
	nextRunRep.on("change", syncRunnerOrder);

	type StudioMessage = Extract<keyof MessageMap, `studio:${string}`>;

	// 失敗したら理由をログに残し、送り主にも返す
	const listen = <T extends StudioMessage>(
		name: T,
		action: (data: MessageMap[T]["data"]) => void,
	) => {
		nodecg.listenFor(name, (data, cb) => {
			let error: string | null = null;
			try {
				action(data);
			} catch (e) {
				error = e instanceof Error ? e.message : String(e);
				nodecg.log.warn(`[${name}] ${error}`);
			}
			if (cb && !cb.handled) {
				(cb as (error: string | null) => void)(error);
			}
		});
	};

	listen("studio:loadRun", ({studio: id, source}) => {
		const value = getValue(id);
		const run =
			typeof source === "number"
				? findRun(source)
				: clone((source === "current" ? currentRunRep : nextRunRep).value);
		if (!run) {
			throw new Error(`No ${source} run to load`);
		}
		value.run = run;
		value.audio = presetAudio(id, run);
	});

	// 編集した内容を捨てて、スケジュールの内容に戻す。マイク割り当ては変えない
	listen("studio:refreshRun", ({studio: id}) => {
		const value = getValue(id);
		value.run = findRun(value.run?.pk);
	});

	listen("studio:modifyRun", ({studio: id, run}) => {
		const value = getValue(id);
		// 編集している間に別の RTA が読み込まれていたら、上書きしない
		if (value.run?.pk !== run.pk) {
			throw new Error(`Run ${run.pk} is not loaded in studio ${id}`);
		}
		value.run = run;
	});

	listen("studio:setLayout", ({studio: id, layout}) => {
		if (!LAYOUTS.includes(layout)) {
			throw new Error(`Unknown layout: ${layout}`);
		}
		getValue(id).layout = layout;
	});

	listen("studio:setAudio", ({studio: id, audio}) => {
		getValue(id).audio = audio;
	});

	listen("studio:applyAudioPreset", ({studio: id}) => {
		const value = getValue(id);
		if (value.run) {
			value.audio = presetAudio(id, value.run);
		}
	});
};
