import type {MeterValues, StripKind} from "../shared/types";

/**
 * WING ネイティブ (バイナリ) プロトコルのうち、メーター (channel 3) だけを扱う。
 * WING Remote Protocols "Channel 3: Metering" / Table 4, 5 準拠。
 * nodecg 側 src/extension/wing.ts で実機 (fw 2.x) 検証済みの手順と同じ。
 *
 *   ポート宣言 : df d3 | d3 <port hi> <port lo>
 *   要求      : df d3 | d4 <report id 4B> dc <type> <idx...> <type> <idx...> de
 *   延長      : df d3 | d4 <report id 4B>          (5 秒でタイムアウトするので定期送信)
 *   受信 (UDP): <report id 4B> <int16 BE × N>       値は 1/256 dB
 *
 * ch / aux / bus / main / matrix は 1 本あたり 8 値:
 *   [0] input L  [1] input R  [2] output L  [3] output R
 *   [4] gate key [5] gate gain [6] dyn key   [7] dyn gain
 * インデックスは 0 始まり (バイト値 n = ストリップ n+1)。
 */

const ESC = 0xdf;
const CH_BASE = 0xd0;
const NUM_CHANNELS = 14;

export const METER_TYPE: Record<StripKind, number> = {
	ch: 0xa0,
	aux: 0xa1,
	bus: 0xa2,
	main: 0xa3,
	mtx: 0xa4,
};

export const VALUES_PER_STRIP = 8;

/**
 * チャンネル切替 (df d<n>) を付けて送信データをエスケープする。
 * データ中の 0xdf の直後にチャンネル ID と紛らわしいバイトが来る場合は 0xde に置き換える
 * (公式サンプル送信ルーチンと同じ規則)。
 */
export const frame = (channelId: number, data: Buffer): Buffer => {
	const out: number[] = [ESC, CH_BASE + channelId];
	let esc = false;
	for (let i = 0; i < data.length; i++) {
		const db = data[i]!;
		if (db === ESC) {
			esc = true;
			out.push(db);
			continue;
		}
		if (esc && db >= CH_BASE && db <= CH_BASE + NUM_CHANNELS) {
			out.push(ESC - 1);
		}
		esc = false;
		out.push(db);
	}
	if (esc) out.push(ESC - 1);
	return Buffer.from(out);
};

const METER_CH = 3;

const u32 = (n: number) => {
	const b = Buffer.alloc(4);
	b.writeUInt32BE(n >>> 0);
	return b;
};

export const buildDeclarePort = (port: number): Buffer =>
	frame(METER_CH, Buffer.from([0xd3, (port >> 8) & 0xff, port & 0xff]));

export type MeterTarget = {kind: StripKind; index: number};

/** 要求順 = 受信データの並び順。同じ順序で parseMeterPacket に渡すこと */
export const buildMeterRequest = (
	reportId: number,
	targets: MeterTarget[],
): Buffer => {
	const body: number[] = [0xd4, ...u32(reportId)];
	if (targets.length > 0) {
		body.push(0xdc);
		let lastKind: StripKind | null = null;
		for (const t of targets) {
			if (t.kind !== lastKind) {
				body.push(METER_TYPE[t.kind]);
				lastKind = t.kind;
			}
			body.push((t.index - 1) & 0x7f);
		}
		body.push(0xde);
	}
	return frame(METER_CH, Buffer.from(body));
};

export const buildMeterRenew = (reportId: number): Buffer =>
	frame(METER_CH, Buffer.from([0xd4, ...u32(reportId)]));

/** 同種別をまとめた並びに整列 (要求をコンパクトにするため) */
export const sortTargets = (targets: MeterTarget[]): MeterTarget[] => {
	const order: StripKind[] = ["ch", "aux", "bus", "main", "mtx"];
	return [...targets].sort(
		(a, b) =>
			order.indexOf(a.kind) - order.indexOf(b.kind) || a.index - b.index,
	);
};

export const parseMeterPacket = (
	buf: Buffer,
	reportId: number,
	targets: MeterTarget[],
): Array<[MeterTarget, MeterValues]> | null => {
	if (buf.length < 4 || buf.readUInt32BE(0) !== reportId >>> 0) return null;
	const out: Array<[MeterTarget, MeterValues]> = [];
	let off = 4;
	for (const t of targets) {
		if (off + VALUES_PER_STRIP * 2 > buf.length) break;
		out.push([
			t,
			[
				buf.readInt16BE(off) / 256,
				buf.readInt16BE(off + 2) / 256,
				buf.readInt16BE(off + 4) / 256,
				buf.readInt16BE(off + 6) / 256,
			],
		]);
		off += VALUES_PER_STRIP * 2;
	}
	return out;
};
