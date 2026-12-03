import {
	STRIP_COUNT,
	type AppConfig,
	type ColumnDef,
	type DestKind,
	type RowDef,
	type SourceKind,
} from "./types";

let seq = 0;
export const newId = (prefix: string) =>
	`${prefix}${Date.now().toString(36)}${(seq++).toString(36)}`;

const col = (
	kind: SourceKind,
	index: number,
	label: string,
	group: string,
): ColumnDef => ({id: `c-${kind}${index}`, kind, index, label, group});

const row = (
	kind: DestKind,
	index: number,
	label: string,
	group: string,
): RowDef => ({id: `r-${kind}${index}`, kind, index, label, group});

/**
 * 初期レイアウト。ch 番号は nodecg 側 audio-config の卓プリセット既定値
 * (A卓: 走者 1-4 / 解説 5-6 / ゲーム 25-28, B卓: 13-16 / 17-18 / 29-32) に合わせてある。
 * 出力先 (会場PA / 配信 / 各走者モニター) のバス番号は仮置きなので、設定画面から実際の卓に合わせて直すこと。
 */
export const createDefaultConfig = (): AppConfig => ({
	wing: {
		address: "",
		oscPort: 2223,
		tcpPort: 2222,
		meterPort: 14136,
		pollIntervalMs: 3000,
		fastPollIntervalMs: 1000,
		useEventSubscription: false,
	},
	server: {port: 17880, lanAccess: false},
	display: {signalThresholdDb: -50, cellWidth: 68},
	rows: [
		row("main", 1, "会場PA", "全体"),
		row("main", 2, "配信", "全体"),
		row("bus", 1, "A卓 走者1", "A卓"),
		row("bus", 2, "A卓 走者2", "A卓"),
		row("bus", 3, "A卓 走者3", "A卓"),
		row("bus", 4, "A卓 走者4", "A卓"),
		row("bus", 5, "B卓 走者1", "B卓"),
		row("bus", 6, "B卓 走者2", "B卓"),
		row("bus", 7, "B卓 走者3", "B卓"),
		row("bus", 8, "B卓 走者4", "B卓"),
	],
	columns: [
		col("ch", 1, "A走者1 マイク", "A卓"),
		col("ch", 2, "A走者2 マイク", "A卓"),
		col("ch", 3, "A走者3 マイク", "A卓"),
		col("ch", 4, "A走者4 マイク", "A卓"),
		col("ch", 5, "A解説1 マイク", "A卓"),
		col("ch", 6, "A解説2 マイク", "A卓"),
		col("ch", 25, "Aゲーム1 LR", "A卓"),
		col("ch", 26, "Aゲーム2 LR", "A卓"),
		col("ch", 27, "Aゲーム3 LR", "A卓"),
		col("ch", 28, "Aゲーム4 LR", "A卓"),
		col("ch", 13, "B走者1 マイク", "B卓"),
		col("ch", 14, "B走者2 マイク", "B卓"),
		col("ch", 15, "B走者3 マイク", "B卓"),
		col("ch", 16, "B走者4 マイク", "B卓"),
		col("ch", 17, "B解説1 マイク", "B卓"),
		col("ch", 18, "B解説2 マイク", "B卓"),
		col("ch", 29, "Bゲーム1 LR", "B卓"),
		col("ch", 30, "Bゲーム2 LR", "B卓"),
		col("ch", 31, "Bゲーム3 LR", "B卓"),
		col("ch", 32, "Bゲーム4 LR", "B卓"),
		col("ch", 33, "観客席マイク", "その他"),
	],
});

const SOURCE_KINDS: SourceKind[] = ["ch", "aux", "bus", "main"];
const DEST_KINDS: DestKind[] = ["bus", "main", "mtx"];

const isObj = (v: unknown): v is Record<string, unknown> =>
	typeof v === "object" && v !== null && !Array.isArray(v);

const num = (v: unknown, def: number, min: number, max: number): number => {
	const n = typeof v === "number" ? v : Number(v);
	if (!Number.isFinite(n)) return def;
	return Math.min(max, Math.max(min, Math.round(n)));
};

const str = (v: unknown, def = ""): string => (typeof v === "string" ? v : def);

const bool = (v: unknown, def: boolean): boolean =>
	typeof v === "boolean" ? v : def;

/**
 * 外部 (ファイル / 画面からの保存 / JSON インポート) から来た設定を検証し、
 * 欠けている項目を既定値で埋める。不正な行・列は捨てる。
 */
export const normalizeConfig = (input: unknown): AppConfig => {
	const def = createDefaultConfig();
	if (!isObj(input)) return def;
	const w = isObj(input["wing"]) ? input["wing"] : {};
	const s = isObj(input["server"]) ? input["server"] : {};
	const d = isObj(input["display"]) ? input["display"] : {};

	const usedIds = new Set<string>();
	const uniqueId = (raw: unknown, prefix: string) => {
		let id = str(raw);
		if (!id || usedIds.has(id)) id = newId(prefix);
		usedIds.add(id);
		return id;
	};

	const rows: RowDef[] = [];
	if (Array.isArray(input["rows"])) {
		for (const r of input["rows"]) {
			if (!isObj(r)) continue;
			const kind = r["kind"] as DestKind;
			if (!DEST_KINDS.includes(kind)) continue;
			rows.push({
				id: uniqueId(r["id"], "r-"),
				kind,
				index: num(r["index"], 1, 1, STRIP_COUNT[kind]),
				label: str(r["label"]),
				group: str(r["group"]),
			});
		}
	}

	const columns: ColumnDef[] = [];
	if (Array.isArray(input["columns"])) {
		for (const c of input["columns"]) {
			if (!isObj(c)) continue;
			const kind = c["kind"] as SourceKind;
			if (!SOURCE_KINDS.includes(kind)) continue;
			columns.push({
				id: uniqueId(c["id"], "c-"),
				kind,
				index: num(c["index"], 1, 1, STRIP_COUNT[kind]),
				label: str(c["label"]),
				group: str(c["group"]),
			});
		}
	}

	return {
		wing: {
			address: str(w["address"]).trim(),
			oscPort: num(w["oscPort"], def.wing.oscPort, 1, 65535),
			tcpPort: num(w["tcpPort"], def.wing.tcpPort, 1, 65535),
			meterPort: num(w["meterPort"], def.wing.meterPort, 1, 65535),
			pollIntervalMs: num(
				w["pollIntervalMs"],
				def.wing.pollIntervalMs,
				200,
				60000,
			),
			fastPollIntervalMs: num(
				w["fastPollIntervalMs"],
				def.wing.fastPollIntervalMs,
				100,
				60000,
			),
			useEventSubscription: bool(
				w["useEventSubscription"],
				def.wing.useEventSubscription,
			),
		},
		server: {
			port: num(s["port"], def.server.port, 1, 65535),
			lanAccess: bool(s["lanAccess"], def.server.lanAccess),
		},
		display: {
			signalThresholdDb: num(
				d["signalThresholdDb"],
				def.display.signalThresholdDb,
				-90,
				0,
			),
			cellWidth: num(d["cellWidth"], def.display.cellWidth, 40, 200),
		},
		rows: Array.isArray(input["rows"]) ? rows : def.rows,
		columns: Array.isArray(input["columns"]) ? columns : def.columns,
	};
};
