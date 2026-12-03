/**
 * 開発用の簡易 WING シミュレータ。実機が無くても画面の確認ができるようにする。
 * 実装しているのはこのアプリが使う範囲だけ:
 *   - UDP 2222 "WING?" ディスカバリ
 *   - OSC (UDP 2223): `/?`, ノードダンプ `/<kind>/<n> ,s *`, `$mute` `$fdr` `$name` `$col` の読み出し, `/*S` 購読
 *   - TCP 2222 channel 3 のメーター要求 → UDP でメーターパケット送信 (20Hz)
 *
 * 使い方:  npm run sim [-- --host 127.0.0.1 --osc-port 2223 --tcp-port 2222]
 * アプリ側の WING アドレスに 127.0.0.1 を入れる。
 *
 * 動作確認用に「B卓走者2のマイク(ch14) が A卓走者2のモニター(bus2) に入っている」誤設定を仕込んである。
 */
import dgram from "node:dgram";
import net from "node:net";
import {encodeOsc, decodeOsc, type OscOutArg} from "../src/wing/osc";
import type {StripKind} from "../src/shared/types";

const args = process.argv.slice(2);
const opt = (name: string, def: string) => {
	const i = args.indexOf(`--${name}`);
	return i >= 0 ? args[i + 1] ?? def : def;
};
const HOST = opt("host", "127.0.0.1");
const OSC_PORT = Number(opt("osc-port", "2223"));
const TCP_PORT = Number(opt("tcp-port", "2222"));

// ---------------------------------------------------------------------------
// 状態
// ---------------------------------------------------------------------------

type Send = {
	on: number;
	lvl: number;
	mode?: string;
	pon?: number;
	pre?: number;
};
type Strip = {
	kind: StripKind;
	index: number;
	name: string;
	col: number;
	mute: number;
	fdr: number;
	grpMute: number; // ミュートグループ由来のミュート ($mute に反映)
	main: Send[]; // 1..4
	send: Record<string, Send>; // "1".."16", "MX1".."MX8"
	/** シミュレーション用の信号の性質 */
	signal: "speech" | "music" | "crowd" | "none";
	level: number; // 入力の基準レベル dBFS
};

const COUNTS: Record<StripKind, number> = {
	ch: 40,
	aux: 8,
	bus: 16,
	main: 4,
	mtx: 8,
};
const strips = new Map<string, Strip>();
const key = (k: StripKind, i: number) => `${k}:${i}`;
const get = (k: StripKind, i: number) => strips.get(key(k, i))!;

for (const kind of Object.keys(COUNTS) as StripKind[]) {
	for (let i = 1; i <= COUNTS[kind]; i++) {
		const s: Strip = {
			kind,
			index: i,
			name: "",
			col: 1,
			mute: 0,
			fdr: kind === "ch" || kind === "aux" ? -144 : 0,
			grpMute: 0,
			main: [1, 2, 3, 4].map((m) => ({on: m === 1 ? 1 : 0, lvl: 0, pre: 0})),
			send: {},
			signal: "none",
			level: -90,
		};
		if (kind === "ch" || kind === "aux" || kind === "bus") {
			if (kind !== "bus") {
				for (let b = 1; b <= 16; b++) {
					s.send[String(b)] = {
						on: 0,
						lvl: -144,
						pon: 0,
						mode: b <= 8 ? "PRE" : b <= 10 ? "GRP" : "POST",
					};
				}
			} else {
				for (let b = 1; b <= 16; b++)
					s.send[String(b)] = {on: 0, lvl: -144, pre: 0};
			}
		}
		if (kind !== "mtx") {
			for (let x = 1; x <= 8; x++) {
				s.send[`MX${x}`] =
					kind === "ch" || kind === "aux"
						? {on: 0, lvl: -144, pon: 0, mode: "PRE"}
						: {on: 0, lvl: -144, pre: 0};
			}
		}
		strips.set(key(kind, i), s);
	}
}

// --- 名前・初期ミックス ---
const setup = (
	ch: number,
	name: string,
	col: number,
	signal: Strip["signal"],
	level: number,
) => {
	const s = get("ch", ch);
	Object.assign(s, {name, col, signal, level, fdr: 0});
	s.main[0] = {on: 1, lvl: 0, pre: 0};
	s.main[1] = {on: 1, lvl: 0, pre: 0};
};
for (const [deck, base, game, busBase] of [
	["A", 1, 25, 1],
	["B", 13, 29, 5],
] as const) {
	for (let r = 0; r < 4; r++) {
		setup(base + r, `${deck}走者${r + 1}`, deck === "A" ? 3 : 5, "speech", -24);
		setup(game + r, `${deck} Game${r + 1}`, deck === "A" ? 4 : 6, "music", -18);
	}
	setup(base + 4, `${deck}解説1`, 8, "speech", -26);
	setup(base + 5, `${deck}解説2`, 8, "speech", -26);
	// 走者モニター: 卓内マイク全員 + 解説 + 自分のゲーム音
	for (let r = 0; r < 4; r++) {
		const bus = String(busBase + r);
		for (let m = 0; m < 6; m++) {
			get("ch", base + m).send[bus] = {
				on: 1,
				lvl: m === r ? 0 : m >= 4 ? -5 : -10,
				pon: 0,
				mode: "PRE",
			};
		}
		get("ch", game + r).send[bus] = {on: 1, lvl: 0, pon: 0, mode: "POST"};
		get("bus", busBase + r).name = `${deck}-Mon${r + 1}`;
		get("bus", busBase + r).col = deck === "A" ? 3 : 5;
	}
}
setup(33, "観客", 10, "crowd", -36);
get("ch", 33).main[0] = {on: 0, lvl: -144, pre: 0}; // 観客マイクは PA に返さない
get("ch", 33).send["1"] = {on: 0, lvl: -20, pon: 0, mode: "POST"}; // on=0 の例
// 誤設定: B走者2 マイク → A卓走者2 モニター
get("ch", 14).send["2"] = {on: 1, lvl: -6, pon: 0, mode: "POST"};
// ゲーム音はPAには返さない
for (const g of [25, 26, 27, 28, 29, 30, 31, 32]) {
	get("ch", g).main[0] = {on: 1, lvl: -144, pre: 0};
}
get("ch", 31).mute = 1; // ミュート中のゲーム音
get("ch", 6).grpMute = 1; // ミュートグループでミュート中
get("main", 1).name = "PA";
get("main", 2).name = "Stream";
get("main", 2).fdr = -3;
get("bus", 8).mute = 1;

// ---------------------------------------------------------------------------
// ノードダンプ文字列の生成 (WING の `,s *` 形式)
// ---------------------------------------------------------------------------

const fmtDb = (v: number) => (v <= -144 ? "-oo" : v.toFixed(1));

const sendFields = (s: Send, src: StripKind) =>
	src === "ch" || src === "aux"
		? `on=${s.on},lvl=${fmtDb(s.lvl)},pon=${s.pon ?? 0},mode=${
				s.mode ?? "PRE"
		  },plink=0,pan=0`
		: `on=${s.on},lvl=${fmtDb(s.lvl)},pre=${s.pre ?? 0}`;

const dumpOf = (s: Strip): string => {
	const parts: string[] = [];
	// パーサの試験を兼ねて、使わない階層もそれらしく入れておく
	parts.push(
		"in.set.srcauto=0,altsrc=0,inv=0,trim=0.0,bal=0.0,dlymode=M,dly=0.1,dlyon=0",
		".conn.grp=LCL,in=1,altgrp=OFF,altin=1",
		"..flt.lc=0,lcf=100.2,lcs=24,hc=0,hcf=10k02,hcs=12,tf=0,mdl=TILT,tilt=0.00",
		`.clink=1,col=${s.col},name=${
			s.name.includes(",") ? `'${s.name}'` : s.name
		},icon=0,led=1,mute=${s.mute},fdr=${fmtDb(s.fdr)},pan=0,wid=100`,
		"gate.on=0,mdl=GATE,thr=-40.0,range=40.0,ratio='1:3'",
	);
	if (s.kind !== "mtx") {
		if (s.kind !== "main") {
			parts.push(
				`.main.1.${s.main
					.map(
						(m, i) =>
							`${i === 0 ? "" : `.${i + 1}.`}on=${m.on},lvl=${fmtDb(
								m.lvl,
							)},pre=${m.pre ?? 0}`,
					)
					.join(",")}`,
			);
		}
		const sendKeys = Object.keys(s.send);
		if (sendKeys.length > 0) {
			const ups = s.kind === "main" ? "." : "..";
			parts.push(
				`${ups}send.` +
					sendKeys
						.map(
							(k, i) =>
								`${i === 0 ? "" : "."}${k}.${sendFields(s.send[k]!, s.kind)}`,
						)
						.join(","),
			);
			parts.push("..tapwid=100,tags=");
		}
	}
	return parts.join(",");
};

// ---------------------------------------------------------------------------
// OSC
// ---------------------------------------------------------------------------

const osc = dgram.createSocket("udp4");
let subscriber: {address: string; port: number; until: number} | null = null;

const reply = (to: dgram.RemoteInfo, address: string, a: OscOutArg[]) =>
	osc.send(encodeOsc(address, a), to.port, to.address);

const oscLeaf = (s: Strip, leaf: string): OscOutArg[] | null => {
	switch (leaf) {
		case "$mute": {
			const v = s.mute || s.grpMute ? 1 : 0;
			return [
				{type: "s", value: String(v)},
				{type: "f", value: v * 0.5},
				{type: "i", value: v},
			];
		}
		case "$fdr":
		case "fdr":
			return [
				{type: "s", value: fmtDb(s.fdr)},
				{type: "f", value: 0.5},
				{type: "f", value: s.fdr},
			];
		case "$name":
		case "name":
			return [{type: "s", value: s.name}];
		case "$col":
		case "col":
			return [
				{type: "s", value: String(s.col)},
				{type: "f", value: 0},
				{type: "i", value: s.col},
			];
		case "mute":
			return [
				{type: "s", value: String(s.mute)},
				{type: "f", value: s.mute},
				{type: "i", value: s.mute},
			];
	}
	return null;
};

osc.on("message", (msg, rinfo) => {
	const m = decodeOsc(msg);
	if (!m) return;
	if (m.address === "/?") {
		reply(rinfo, "/?", [
			{type: "s", value: `WING,${HOST},SIM,ngc-full,SIM0001,3.0.6-sim`},
		]);
		return;
	}
	if (m.address === "/*S") {
		subscriber = {
			address: rinfo.address,
			port: rinfo.port,
			until: Date.now() + 10000,
		};
		return;
	}
	const match = /^\/(ch|aux|bus|main|mtx)\/(\d+)(?:\/(.+))?$/.exec(m.address);
	if (!match) return;
	const s = strips.get(key(match[1] as StripKind, Number(match[2])));
	if (!s) return;
	if (!match[3]) {
		if (m.args[0] === "*")
			reply(rinfo, m.address, [{type: "s", value: dumpOf(s)}]);
		return;
	}
	const a = oscLeaf(s, match[3]);
	if (a) reply(rinfo, m.address, a);
});
osc.bind(OSC_PORT, HOST, () =>
	console.log(`[sim] OSC  udp://${HOST}:${OSC_PORT}`),
);

const pushEvent = (address: string, a: OscOutArg) => {
	if (!subscriber || subscriber.until < Date.now()) return;
	osc.send(encodeOsc(address, [a]), subscriber.port, subscriber.address);
};

// ---------------------------------------------------------------------------
// ディスカバリ (UDP 2222)
// ---------------------------------------------------------------------------

const disc = dgram.createSocket("udp4");
disc.on("message", (msg, rinfo) => {
	if (msg.toString() !== "WING?") return;
	disc.send(
		Buffer.from(`WING,${HOST},WING-SIM,ngc-full,SIM0001,3.0.6-sim`),
		rinfo.port,
		rinfo.address,
	);
});
disc.bind(TCP_PORT, HOST);

// ---------------------------------------------------------------------------
// メーター (TCP 2222 channel 3 → UDP)
// ---------------------------------------------------------------------------

const TYPE_KIND: Record<number, StripKind> = {
	0xa0: "ch",
	0xa1: "aux",
	0xa2: "bus",
	0xa3: "main",
	0xa4: "mtx",
};

type MeterSub = {
	address: string;
	port: number;
	reportId: number;
	targets: Array<[StripKind, number]>;
	until: number;
};

const meterSubs = new Set<MeterSub>();

net
	.createServer((sock) => {
		const sub: MeterSub = {
			address: (sock.remoteAddress ?? "127.0.0.1").replace(/^::ffff:/, ""),
			port: 0,
			reportId: 0,
			targets: [],
			until: 0,
		};
		meterSubs.add(sub);
		let channel = -1;
		let esc = false;
		let pending: number[] = [];

		const consume = () => {
			// pending を channel 3 のトークン列として解釈
			let i = 0;
			while (i < pending.length) {
				const t = pending[i]!;
				if (t === 0xd3) {
					if (i + 3 > pending.length) break;
					sub.port = (pending[i + 1]! << 8) | pending[i + 2]!;
					i += 3;
				} else if (t === 0xd4) {
					if (i + 5 > pending.length) break;
					sub.reportId =
						((pending[i + 1]! << 24) |
							(pending[i + 2]! << 16) |
							(pending[i + 3]! << 8) |
							pending[i + 4]!) >>>
						0;
					sub.until = Date.now() + 5000;
					i += 5;
				} else if (t === 0xdc) {
					const end = pending.indexOf(0xde, i);
					if (end < 0) break;
					const targets: Array<[StripKind, number]> = [];
					let kind: StripKind | null = null;
					for (const b of pending.slice(i + 1, end)) {
						if (b >= 0xa0) kind = TYPE_KIND[b] ?? null;
						else if (kind) targets.push([kind, b + 1]);
					}
					sub.targets = targets;
					i = end + 1;
				} else {
					i++;
				}
			}
			pending = pending.slice(i);
		};

		sock.on("data", (data) => {
			for (const b of data) {
				if (b === 0xdf && !esc) {
					esc = true;
					continue;
				}
				let db = b;
				if (esc) {
					esc = false;
					if (b >= 0xd0 && b < 0xde) {
						channel = b - 0xd0;
						continue;
					}
					if (b === 0xde) db = 0xdf;
					else if (channel === 3) pending.push(0xdf);
				}
				if (channel === 3) pending.push(db);
			}
			consume();
		});
		sock.on("close", () => meterSubs.delete(sub));
		sock.on("error", () => meterSubs.delete(sub));
	})
	.listen(TCP_PORT, HOST, () =>
		console.log(`[sim] TCP  tcp://${HOST}:${TCP_PORT} (meters)`),
	);

// 信号生成
const t0 = Date.now();
const noise = (seed: number, t: number) =>
	Math.sin(t * 1.3 + seed) *
	Math.sin(t * 0.37 + seed * 2.1) *
	Math.sin(t * 3.1 + seed * 0.7);

const inputLevel = (s: Strip, t: number): number => {
	switch (s.signal) {
		case "speech": {
			// 喋っている / 黙っている を数秒単位で切り替え
			const talking = noise(s.index * 7.7, t * 0.25) > 0.05;
			return talking ? s.level + 8 * Math.abs(noise(s.index, t * 6)) : -70;
		}
		case "music":
			return s.level + 4 * noise(s.index * 3.3, t * 2);
		case "crowd":
			return s.level + 6 * Math.abs(noise(s.index * 5.1, t));
		default:
			return -128;
	}
};

const dbSum = (dbs: number[]) => {
	let p = 0;
	for (const d of dbs) if (d > -128) p += 10 ** (d / 10);
	return p > 0 ? 10 * Math.log10(p) : -128;
};

const clampDb = (d: number) => Math.max(-128, Math.min(10, d));

const computeLevels = () => {
	const t = (Date.now() - t0) / 1000;
	const levels = new Map<string, [number, number, number, number]>();
	const isMuted = (s: Strip) => s.mute === 1 || s.grpMute === 1;
	const contributions = new Map<string, number[]>();
	const add = (k: string, d: number) => {
		const arr = contributions.get(k) ?? [];
		arr.push(d);
		contributions.set(k, arr);
	};

	for (const kind of ["ch", "aux"] as StripKind[]) {
		for (let i = 1; i <= COUNTS[kind]; i++) {
			const s = get(kind, i);
			const inL = clampDb(inputLevel(s, t));
			const inR = s.signal === "music" ? clampDb(inL - 1.5) : inL;
			const post = isMuted(s) ? -128 : clampDb(Math.max(inL, inR) + s.fdr);
			levels.set(key(kind, i), [inL, inR, post, post]);
			for (let b = 1; b <= 16; b++) {
				const sd = s.send[String(b)]!;
				if (!sd.on || sd.lvl <= -144 || (isMuted(s) && !sd.pon)) continue;
				const base = sd.mode === "PRE" ? Math.max(inL, inR) : post;
				add(key("bus", b), base + sd.lvl);
			}
			s.main.forEach((m, mi) => {
				if (m.on && m.lvl > -144) add(key("main", mi + 1), post + m.lvl);
			});
		}
	}
	for (const kind of ["bus", "main", "mtx"] as StripKind[]) {
		for (let i = 1; i <= COUNTS[kind]; i++) {
			const s = get(kind, i);
			const inp = clampDb(dbSum(contributions.get(key(kind, i)) ?? []));
			const out = isMuted(s) ? -128 : clampDb(inp + s.fdr);
			levels.set(key(kind, i), [inp, inp, out, out]);
		}
	}
	return levels;
};

const meterOut = dgram.createSocket("udp4");
setInterval(() => {
	if (meterSubs.size === 0) return;
	const levels = computeLevels();
	const now = Date.now();
	for (const sub of meterSubs) {
		if (!sub.port || sub.until < now || sub.targets.length === 0) continue;
		const buf = Buffer.alloc(4 + sub.targets.length * 16);
		buf.writeUInt32BE(sub.reportId, 0);
		sub.targets.forEach(([kind, idx], n) => {
			const v = levels.get(key(kind, idx)) ?? [-128, -128, -128, -128];
			const off = 4 + n * 16;
			v.forEach((d, j) => buf.writeInt16BE(Math.round(d * 256), off + j * 2));
		});
		meterOut.send(buf, sub.port, sub.address);
	}
}, 50);

// ---------------------------------------------------------------------------
// 状態をときどき変える (リアルタイム反映の確認用)
// ---------------------------------------------------------------------------

let tick = 0;
setInterval(() => {
	tick++;
	// 観客マイクのフェーダーを上げ下げ
	const crowd = get("ch", 33);
	crowd.fdr = tick % 2 === 0 ? -144 : -6;
	pushEvent("/ch/33/fdr", {type: "f", value: crowd.fdr});
	pushEvent("/ch/33/$fdr", {type: "f", value: crowd.fdr});
	// A走者4 マイクのミュートを切り替え
	const a4 = get("ch", 4);
	a4.mute = tick % 3 === 0 ? 1 : 0;
	pushEvent("/ch/4/mute", {type: "i", value: a4.mute});
	pushEvent("/ch/4/$mute", {type: "i", value: a4.mute});
	// B Game2 → bus 6 のセンドレベルを揺らす
	const g = get("ch", 30).send["6"]!;
	g.lvl = tick % 4 < 2 ? 0 : -12;
	pushEvent("/ch/30/send/6/lvl", {type: "f", value: g.lvl});
}, 4000);

console.log(
	"[sim] WING シミュレータ起動。アプリの接続先に",
	HOST,
	"を指定してください",
);
