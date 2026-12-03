import type {
	DestKind,
	MeterValues,
	SourceKind,
	StripKind,
	StripState,
} from "./types";

/**
 * 「入力 (src) が 出力先 (dst) にどう送られているか」を WING の状態から解決する。
 *
 * WING の経路と OSC パス (WING Remote Protocols より):
 *   ch/aux  → bus  : /ch/N/send/B/{on,lvl,mode(PRE|POST|GRP),pon}
 *   bus     → bus  : /bus/N/send/B/{on,lvl,pre}   (自分自身へは送れない)
 *   ch/aux/bus → main : /ch/N/main/M/{on,lvl,pre}
 *   ch/aux  → mtx  : /ch/N/send/MXx/{on,lvl,mode,pon}
 *   bus/main → mtx : /bus/N/send/MXx/{on,lvl,pre}
 */

export const DB_FLOOR = -144;

export type Tap = "PRE" | "POST" | "GRP";

export type SendInfo = {
	/** この組み合わせで経路が存在し得るか (例: main → bus は存在しない) */
	possible: boolean;
	/** WING から値を読めているか */
	known: boolean;
	on: boolean;
	/** センドレベル dB (-144 = -∞) */
	level: number;
	tap: Tap | null;
	/** pre always on (ミュートされても送られ続ける) */
	preAlwaysOn: boolean;
	/** on かつレベルが -∞ でない = 何かしら送られる設定になっている */
	active: boolean;
};

const NOT_POSSIBLE: SendInfo = {
	possible: false,
	known: true,
	on: false,
	level: DB_FLOOR,
	tap: null,
	preAlwaysOn: false,
	active: false,
};

/** "-oo" / "-144" / "0.0" などを dB 数値に */
export const parseDb = (v: string | undefined): number | null => {
	if (v === undefined) return null;
	const s = v.trim();
	if (s === "" || s === "-oo" || s === "-inf") return DB_FLOOR;
	const n = Number(s);
	if (!Number.isFinite(n)) return null;
	return n <= DB_FLOOR ? DB_FLOOR : n;
};

const parseBool = (v: string | undefined): boolean | null => {
	if (v === undefined) return null;
	const s = v.trim().toUpperCase();
	if (s === "1" || s === "ON" || s === "TRUE") return true;
	if (s === "0" || s === "OFF" || s === "FALSE") return false;
	const n = Number(s);
	return Number.isFinite(n) ? n >= 0.5 : null;
};

/** src から dst へのセンドを表す params のプレフィックス。経路が無ければ null */
export const sendPrefix = (
	srcKind: SourceKind,
	srcIndex: number,
	dstKind: DestKind,
	dstIndex: number,
): string | null => {
	switch (dstKind) {
		case "bus":
			if (srcKind === "main") return null;
			if (srcKind === "bus" && srcIndex === dstIndex) return null;
			return `send/${dstIndex}`;
		case "main":
			if (srcKind === "main") return null;
			return `main/${dstIndex}`;
		case "mtx":
			return `send/MX${dstIndex}`;
	}
};

export const resolveSend = (
	src: StripState | undefined,
	srcKind: SourceKind,
	srcIndex: number,
	dstKind: DestKind,
	dstIndex: number,
): SendInfo => {
	const prefix = sendPrefix(srcKind, srcIndex, dstKind, dstIndex);
	if (prefix === null) return NOT_POSSIBLE;
	const p = src?.params ?? {};
	const onRaw = parseBool(p[`${prefix}/on`]);
	const level = parseDb(p[`${prefix}/lvl`]);
	const known = onRaw !== null && level !== null;
	const on = onRaw ?? false;
	const lvl = level ?? DB_FLOOR;

	let tap: Tap | null = null;
	const mode = p[`${prefix}/mode`]?.trim().toUpperCase();
	if (mode === "PRE" || mode === "POST" || mode === "GRP") {
		tap = mode;
	} else {
		// bus/main 系センドと main 送りは pre スイッチ (0 = post)
		const pre = parseBool(p[`${prefix}/pre`] ?? p["main/pre"]);
		if (pre !== null) tap = pre ? "PRE" : "POST";
	}

	return {
		possible: true,
		known,
		on,
		level: lvl,
		tap,
		preAlwaysOn: parseBool(p[`${prefix}/pon`]) ?? false,
		active: on && lvl > DB_FLOOR,
	};
};

/** ストリップが実効的にミュートされているか (自分のミュート or ミュートグループ / DCA) */
export const isEffectivelyMuted = (s: StripState | undefined): boolean => {
	if (!s) return false;
	if (s.effMute !== null) return s.effMute > 0;
	return s.mute === true;
};

const maxDb = (a: number, b: number) => (a > b ? a : b);

/**
 * いま実際に src から dst へ流れ込んでいる音量の推定値 (dBFS)。
 * 経路が無い / 無音なら null。
 *
 * - POST / GRP: チャンネル出力メーター (ポストフェーダー) + センドレベル
 * - PRE       : チャンネル入力メーター + センドレベル (EQ・ダイナミクス前なので目安)
 * - ミュート中は pre always on のセンド以外は流れないものとみなす
 *
 * あくまで「光らせる」ための目安で、厳密なバス入力レベルではない。
 */
export const estimateFlowDb = (
	src: StripState | undefined,
	meter: MeterValues | undefined,
	send: SendInfo,
): number | null => {
	if (!send.active || !meter) return null;
	if (isEffectivelyMuted(src) && !send.preAlwaysOn) return null;
	const base =
		send.tap === "PRE" ? maxDb(meter[0], meter[1]) : maxDb(meter[2], meter[3]);
	const db = base + send.level;
	return db > -90 ? db : null;
};

/**
 * WING (X32 系) のフェーダーカーブ。dB → 0..1 の位置。
 * 実機の正規化値 (0dB = 0.75, -2dB = 0.70, +10dB = 1.0) と一致する。
 */
export const dbToFader = (db: number | null): number => {
	if (db === null || db <= DB_FLOOR) return 0;
	let f: number;
	if (db < -60) f = (db + 90) / 480;
	else if (db < -30) f = (db + 70) / 160;
	else if (db < -10) f = (db + 50) / 80;
	else f = (db + 30) / 40;
	return Math.min(1, Math.max(0, f));
};

export const formatDb = (db: number | null): string => {
	if (db === null) return "?";
	if (db <= DB_FLOOR) return "-∞";
	return (db > 0 ? "+" : "") + db.toFixed(1);
};

export const isSourceKind = (k: StripKind): k is SourceKind =>
	k === "ch" || k === "aux" || k === "bus" || k === "main";
