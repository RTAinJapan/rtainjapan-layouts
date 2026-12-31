// BEHRINGER WING の疑似サーバー (開発・動作確認用)
//
// src/extension/wing.ts が使う範囲だけを再現する:
//   - TCP (既定 2222) のネイティブ プロトコル channel 3 でメーター要求を受け、
//     約 20Hz で UDP にバイナリ メーターパケットを送る
//   - UDP (既定 2223) の OSC で /ch/N/$mute, $fdr, main/M/{on,lvl} の問い合わせに答える
//   - OSC で /ch/N/fdr などに値を書くとフェーダーが動く (wing-fader.ts のフェード用)。
//     aux / bus / main / mtx / dca のフェーダーとミュートも同じように読み書きできる
//   - OSC で /ch/N/send/B/{on,lvl} と /aux/N/send/B/{on,lvl} (バスへの送り) を読み書きする
//
// 起動:
//   npx tsx src/extension/debug/fake-wing.ts [options]
//   npx tsx src/extension/debug/fake-wing.ts --help
//
// 起動中は標準入力からコマンドでチャンネルの状態を変えられる (help で一覧)。
// 詳しい使い方は docs/wing.md の「疑似サーバー」を参照。

import net from "node:net";
import dgram from "node:dgram";
import fs from "node:fs";
import readline from "node:readline";
import {parseArgs} from "node:util";

// ---- 引数 -------------------------------------------------------

const USAGE = `Usage: npx tsx src/extension/debug/fake-wing.ts [options]

Options:
  --bind <addr>         待ち受けアドレス (既定 0.0.0.0)
  --tcp-port <port>     ネイティブ プロトコル (メーター要求) の TCP ポート (既定 2222)
  --osc-port <port>     OSC の UDP ポート (既定 2223)
  --meter-host <addr>   メーターの送り先ホスト (既定: TCP で繋いできた相手)
  --meter-port <port>   メーターの送り先ポート (既定: 相手が要求で宣言したポート、
                        宣言がなければ 14135)
  --interval <ms>       メーターの送信間隔 (既定 50 = 約 20Hz)
  -e, --exec <command>  起動時に実行するコマンド。複数回指定できる
  --scenario <file>     起動時にコマンドを 1 行ずつ実行するファイル (wait <ms> で待つ)
  --loop                --scenario を最後まで実行したら最初から繰り返す
  -v, --verbose         受信した OSC / メーター要求をすべて表示する
  -h, --help            このヘルプを表示する
`;

const parsePort = (name: string, value: string | undefined, def: number) => {
	if (value === undefined) return def;
	const n = Number(value);
	if (!Number.isInteger(n) || n < 0 || n > 65535) {
		console.error(`--${name}: invalid port "${value}"`);
		process.exit(2);
	}
	return n;
};

const {values: opts} = (() => {
	try {
		return parseArgs({
			options: {
				bind: {type: "string", default: "0.0.0.0"},
				"tcp-port": {type: "string"},
				"osc-port": {type: "string"},
				"meter-host": {type: "string"},
				"meter-port": {type: "string"},
				interval: {type: "string"},
				exec: {type: "string", short: "e", multiple: true},
				scenario: {type: "string"},
				loop: {type: "boolean", default: false},
				verbose: {type: "boolean", short: "v", default: false},
				help: {type: "boolean", short: "h", default: false},
			},
		});
	} catch (e) {
		console.error((e as Error).message);
		console.error(USAGE);
		process.exit(2);
	}
})();

if (opts.help) {
	console.log(USAGE);
	process.exit(0);
}

const BIND = opts.bind ?? "0.0.0.0";
const TCP_PORT = parsePort("tcp-port", opts["tcp-port"], 2222);
const OSC_PORT = parsePort("osc-port", opts["osc-port"], 2223);
const METER_HOST = opts["meter-host"];
const METER_PORT =
	opts["meter-port"] !== undefined
		? parsePort("meter-port", opts["meter-port"], 14135)
		: undefined;
const DEFAULT_METER_PORT = 14135;
const INTERVAL_MS = Math.max(5, Number(opts.interval ?? 50) || 50);
const VERBOSE = opts.verbose ?? false;

const log = (...a: unknown[]) => console.log("[fake-wing]", ...a);
const debug = (...a: unknown[]) => {
	if (VERBOSE) log(...a);
};

// ---- 卓の状態 ---------------------------------------------------

const CHANNEL_COUNT = 40;
const MAIN_COUNT = 4;
const SILENT_DB = -128; // メーターの最小値 (int16 -32768 / 256)
const FADER_MIN_DB = -144; // フェーダー最下 (-oo)
const FADER_MAX_DB = 10;

type MainSend = {on: number; lvl: number};
type ChannelState = {
	name: string; // 卓に表示する名前 (16 文字まで)。空なら名前なし
	level: number; // マイク入力レベル (dBFS)。メーターの input L/R に出す
	mute: number; // 0 | 1
	fdr: number; // フェーダー (dB)
	main: MainSend[]; // index 0..3 = main 1..4
};

const channels: ChannelState[] = Array.from({length: CHANNEL_COUNT}, () => ({
	name: "",
	level: SILENT_DB,
	mute: 0,
	fdr: FADER_MIN_DB,
	main: Array.from({length: MAIN_COUNT}, () => ({on: 1, lvl: 0})),
}));

// ch は 1 始まり
const chState = (ch: number): ChannelState | undefined => channels[ch - 1];

// チャンネル以外のストリップ。フェーダーとミュートだけ持つ (メーターは無音)
const STRIP_COUNTS = {aux: 8, bus: 16, main: 4, mtx: 8, dca: 16} as const;
type StripState = {name: string; mute: number; fdr: number};
const strips = new Map<string, StripState>();
for (const [kind, count] of Object.entries(STRIP_COUNTS)) {
	for (let n = 1; n <= count; n++) {
		strips.set(`${kind}/${n}`, {name: "", mute: 0, fdr: FADER_MIN_DB});
	}
}

// バスへの送り。ch と aux だけが持つ。初期状態は実機の初期化直後と同じ OFF / -oo
const SEND_COUNT = 16;
type BusSend = {on: number; lvl: number};
const sends = new Map<string, BusSend[]>();
for (const [kind, count] of [
	["ch", CHANNEL_COUNT],
	["aux", STRIP_COUNTS.aux],
] as const) {
	for (let n = 1; n <= count; n++) {
		sends.set(
			`${kind}/${n}`,
			Array.from({length: SEND_COUNT}, () => ({on: 0, lvl: FADER_MIN_DB})),
		);
	}
}

// talk: 一定周期で 喋る (dB) / 黙る (silent) を繰り返す
type Talk = {timer: NodeJS.Timeout; onMs: number; offMs: number; db: number};
const talks = new Map<number, Talk>();

// ---- 値の変換 ---------------------------------------------------

const clamp = (v: number, lo: number, hi: number) =>
	Math.min(hi, Math.max(lo, v));

// WING のフェーダー カーブ (dB → 0..1)。
// 実機の例 `-0.546875 dB → 0.7363` と一致する区分線形で近似する。
const faderToNorm = (db: number): number => {
	if (db <= FADER_MIN_DB) return 0;
	if (db < -60) return Math.max(0, (db + 90) / 480);
	if (db < -30) return (db + 70) / 160;
	if (db < -10) return (db + 50) / 80;
	return clamp((db + 30) / 40, 0, 1);
};

const formatDb = (db: number): string =>
	db <= FADER_MIN_DB ? "-oo" : (Math.round(db * 10) / 10).toFixed(1);

// メーター値: 1/256 dB の int16
const meterRaw = (db: number): number =>
	clamp(Math.round(db * 256), -32768, 32767);

// ---- ネイティブ プロトコル (TCP / channel 3) ---------------------
//
// wing.ts が送るもの:
//   df d3                      channel 3 に切替
//   d3 <port hi> <port lo>     メーターの受信ポート宣言
//   d4 <report id 4B>          要求 (renew)。直後に dc ... de が続けば要求内容の置き換え
//   dc a0 <idx...> de          コレクション。idx はチャンネル 0 始まり
//
// 実機ではほかのトークンやエスケープもあるが、ここでは wing.ts が送るものだけ扱う。

// コレクションの型 (a0 = channel, a1 aux, a2 bus, a3 main, a4 matrix)。
// 1 要素あたり 8 値。データを持つのは channel だけで、ほかは無音を返す。
type MeterItem = {type: number; index: number};
type MeterRequest = {items: MeterItem[]; expiresAt: number};

const METER_TIMEOUT_MS = 5000;
// 実機は、この時間何も受信しなかった TCP 接続を切る
const TCP_IDLE_TIMEOUT_MS = 10000;

type Client = {
	sock: net.Socket;
	name: string;
	declaredPort: number | undefined;
	requests: Map<number, MeterRequest>;
	lastReqId: number | undefined;
	pending: Buffer;
	channel: number | undefined;
};

const clients = new Set<Client>();

const peerHost = (sock: net.Socket): string => {
	const addr = sock.remoteAddress ?? "127.0.0.1";
	return addr.startsWith("::ffff:") ? addr.slice(7) : addr;
};

const describeItems = (items: MeterItem[]): string =>
	items
		.map((it) =>
			it.type === 0xa0
				? `ch${it.index + 1}`
				: `0x${it.type.toString(16)}:${it.index}`,
		)
		.join(" ");

// 1 トークンぶん解釈して消費したバイト数を返す。足りなければ 0 (続きを待つ)。
const consumeToken = (c: Client, buf: Buffer): number => {
	const b = buf[0];
	if (b === undefined) return 0;

	if (b === 0xdf) {
		const next = buf[1];
		if (next === undefined) return 0;
		if (next >= 0xd0 && next <= 0xdd) {
			c.channel = next - 0xd0;
			return 2;
		}
		return 2; // 未対応のエスケープは読み飛ばす
	}

	if (c.channel !== 3) return 1; // channel 3 以外は扱わない

	switch (b) {
		case 0xd3: {
			// 受信ポート宣言
			if (buf.length < 3) return 0;
			c.declaredPort = buf.readUInt16BE(1);
			debug(`${c.name}: declare meter port ${c.declaredPort}`);
			return 3;
		}
		case 0xd4: {
			// 要求 / renew
			if (buf.length < 5) return 0;
			const id = buf.readUInt32BE(1);
			c.lastReqId = id;
			const req = c.requests.get(id);
			if (req) {
				req.expiresAt = Date.now() + METER_TIMEOUT_MS;
				debug(`${c.name}: renew report ${id}`);
			} else {
				// 内容のない要求。続くコレクションで中身が決まる
				c.requests.set(id, {
					items: [],
					expiresAt: Date.now() + METER_TIMEOUT_MS,
				});
				debug(`${c.name}: request report ${id} (no collection yet)`);
			}
			return 5;
		}
		case 0xdc: {
			// コレクション: dc (<type> <idx...>)* de
			const end = buf.indexOf(0xde, 1);
			if (end < 0) return 0;
			const items: MeterItem[] = [];
			let type = 0xa0;
			for (const v of buf.subarray(1, end)) {
				if (v >= 0xa0 && v <= 0xaf) type = v;
				else items.push({type, index: v});
			}
			const id = c.lastReqId;
			if (id === undefined) {
				log(`${c.name}: collection without request id; ignored`);
			} else {
				c.requests.set(id, {
					items,
					expiresAt: Date.now() + METER_TIMEOUT_MS,
				});
				log(`${c.name}: report ${id} subscribes [${describeItems(items)}]`);
			}
			return end + 1;
		}
		default:
			debug(`${c.name}: unknown byte 0x${b.toString(16)}; skipped`);
			return 1;
	}
};

const handleTcpData = (c: Client, chunk: Buffer) => {
	c.pending = Buffer.concat([c.pending, chunk]);
	for (;;) {
		const n = consumeToken(c, c.pending);
		if (n === 0) break;
		c.pending = c.pending.subarray(n);
	}
};

const meterUdp = dgram.createSocket("udp4");
meterUdp.on("error", (err) => log(`meter UDP error: ${err.message}`));

// <report id 4B BE> + 要素ごとに int16 BE × 8
// channel の 8 値: input L, input R, output L, output R,
//                  gate key, gate gain, dyn key, dyn gain
const buildMeterPacket = (id: number, items: MeterItem[]): Buffer => {
	const buf = Buffer.alloc(4 + items.length * 16);
	buf.writeUInt32BE(id >>> 0, 0);
	items.forEach((it, i) => {
		const off = 4 + i * 16;
		const s = it.type === 0xa0 ? channels[it.index] : undefined;
		const input = s ? s.level : SILENT_DB;
		const output =
			s && s.mute === 0 && s.fdr > FADER_MIN_DB ? s.level + s.fdr : SILENT_DB;
		// 実機らしく少し揺らす (±0.5 dB)。無音はそのまま
		const jitter = () => (input > SILENT_DB ? Math.random() - 0.5 : 0);
		buf.writeInt16BE(meterRaw(input + jitter()), off);
		buf.writeInt16BE(meterRaw(input + jitter()), off + 2);
		buf.writeInt16BE(meterRaw(output), off + 4);
		buf.writeInt16BE(meterRaw(output), off + 6);
		buf.writeInt16BE(meterRaw(input), off + 8); // gate key
		buf.writeInt16BE(0, off + 10); // gate gain (リダクションなし)
		buf.writeInt16BE(meterRaw(input), off + 12); // dyn key
		buf.writeInt16BE(0, off + 14); // dyn gain
	});
	return buf;
};

const sendMeters = () => {
	const now = Date.now();
	for (const c of clients) {
		const host = METER_HOST ?? peerHost(c.sock);
		const port = METER_PORT ?? c.declaredPort ?? DEFAULT_METER_PORT;
		for (const [id, req] of c.requests) {
			if (now > req.expiresAt) {
				log(`${c.name}: report ${id} timed out (no renew for 5s)`);
				c.requests.delete(id);
				continue;
			}
			if (req.items.length === 0) continue;
			meterUdp.send(buildMeterPacket(id, req.items), port, host);
		}
	}
};

const tcpServer = net.createServer((sock) => {
	const c: Client = {
		sock,
		name: `${peerHost(sock)}:${sock.remotePort ?? "?"}`,
		declaredPort: undefined,
		requests: new Map(),
		lastReqId: undefined,
		pending: Buffer.alloc(0),
		channel: undefined,
	};
	clients.add(c);
	log(`TCP connected: ${c.name}`);
	sock.on("data", (chunk) =>
		handleTcpData(c, typeof chunk === "string" ? Buffer.from(chunk) : chunk),
	);
	sock.setTimeout(TCP_IDLE_TIMEOUT_MS, () => {
		log(`${c.name}: no data for ${TCP_IDLE_TIMEOUT_MS / 1000}s; closing`);
		sock.destroy();
	});
	sock.on("error", (err) => log(`${c.name}: TCP error: ${err.message}`));
	sock.on("close", () => {
		clients.delete(c);
		log(`TCP closed: ${c.name}`);
	});
});
tcpServer.on("error", (err) => {
	log(`TCP server error: ${err.message}`);
	void shutdown(1);
});

// ---- OSC (UDP) --------------------------------------------------

type OscArg = number | string;
type OscIn = {addr: string; tags: string; args: OscArg[]};

const oscString = (s: string): Buffer => {
	const buf = Buffer.from(s + "\0");
	return Buffer.concat([buf, Buffer.alloc((4 - (buf.length % 4)) % 4)]);
};

const encodeOsc = (addr: string, args: Array<["s" | "f" | "i", OscArg]>) => {
	const parts = [
		oscString(addr),
		oscString("," + args.map(([t]) => t).join("")),
	];
	for (const [t, v] of args) {
		if (t === "s") {
			parts.push(oscString(String(v)));
		} else {
			const b = Buffer.alloc(4);
			if (t === "f") b.writeFloatBE(Number(v));
			else b.writeInt32BE(Math.trunc(Number(v)));
			parts.push(b);
		}
	}
	return Buffer.concat(parts);
};

const readOscString = (msg: Buffer, start: number): [string, number] => {
	let end = start;
	while (end < msg.length && msg[end] !== 0) end++;
	return [msg.toString("utf8", start, end), (end + 4) & ~3];
};

const decodeOsc = (msg: Buffer): OscIn | null => {
	if (msg.length < 4 || msg[0] !== 0x2f) return null;
	const [addr, afterAddr] = readOscString(msg, 0);
	if (afterAddr >= msg.length || msg[afterAddr] !== 0x2c) {
		return {addr, tags: "", args: []};
	}
	const [tagStr, afterTags] = readOscString(msg, afterAddr);
	const tags = tagStr.slice(1);
	const args: OscArg[] = [];
	let i = afterTags;
	for (const t of tags) {
		if ((t === "f" || t === "i") && i + 4 <= msg.length) {
			args.push(t === "f" ? msg.readFloatBE(i) : msg.readInt32BE(i));
			i += 4;
		} else if (t === "s") {
			const [s, next] = readOscString(msg, i);
			args.push(s);
			i = next;
		} else {
			break;
		}
	}
	return {addr, tags, args};
};

// 実機と同じ [表示文字列, 正規化値, 実値] の 3 引数
const oscFaderReply = (addr: string, db: number) =>
	encodeOsc(addr, [
		["s", formatDb(db)],
		["f", faderToNorm(db)],
		["f", db],
	]);
const oscSwitchReply = (addr: string, v: number) =>
	encodeOsc(addr, [
		["s", v ? "ON" : "OFF"],
		["f", v],
		["i", v],
	]);

const oscUdp = dgram.createSocket("udp4");
oscUdp.on("error", (err) => {
	log(`OSC UDP error: ${err.message}`);
	void shutdown(1);
});

const firstNumber = (args: OscArg[]): number | undefined => {
	for (const a of args) if (typeof a === "number") return a;
	for (const a of args) {
		const n = Number(a);
		if (typeof a === "string" && a.trim() !== "" && Number.isFinite(n))
			return n;
	}
	return undefined;
};

// 問い合わせ (引数なし) なら応答を、設定 (引数あり) なら値を変えて応答を返す
const handleOsc = (m: OscIn): Buffer | null => {
	if (m.addr === "/?" || m.addr === "/%3F") {
		// 実機と同じく、応答のアドレスは /*
		return encodeOsc("/*", [
			["s", "WING,127.0.0.1,FAKE-WING,ngc-full,FAKE00000000,2.0-fake"],
		]);
	}

	const setValue = firstNumber(m.args);

	// 疑似サーバー独自: /fake/ch/N/level <dB>  (マイク入力レベル)
	const lvMatch = /^\/fake\/ch\/(\d+)\/level$/.exec(m.addr);
	if (lvMatch) {
		const s = chState(Number(lvMatch[1]));
		if (!s) return null;
		if (setValue !== undefined) setLevel(Number(lvMatch[1]), setValue);
		return encodeOsc(m.addr, [["f", s.level]]);
	}

	// /ch/N/name /ch/N/$name /aux/N/name など (文字列 1 個を付けて送ると名前を変える)
	const nameMatch = /^\/(ch|aux|bus|main|mtx|dca)\/(\d+)\/\$?name$/.exec(
		m.addr,
	);
	if (nameMatch) {
		const s =
			nameMatch[1] === "ch"
				? chState(Number(nameMatch[2]))
				: strips.get(`${nameMatch[1]}/${Number(nameMatch[2])}`);
		if (!s) return null;
		const newName = m.args.find((a): a is string => typeof a === "string");
		if (newName !== undefined) s.name = newName.slice(0, 16);
		return encodeOsc(m.addr, [["s", s.name]]);
	}

	// /ch/N/$mute /ch/N/mute  /ch/N/$fdr /ch/N/fdr
	const chMatch = /^\/ch\/(\d+)\/\$?(mute|fdr)$/.exec(m.addr);
	if (chMatch) {
		const ch = Number(chMatch[1]);
		const s = chState(ch);
		if (!s) return null;
		if (chMatch[2] === "mute") {
			if (setValue !== undefined) setMute(ch, setValue);
			return oscSwitchReply(m.addr, s.mute);
		}
		if (setValue !== undefined) setFader(ch, setValue);
		return oscFaderReply(m.addr, s.fdr);
	}

	// /bus/N/fdr /dca/N/mute など、チャンネル以外のストリップ
	const stripMatch = /^\/(aux|bus|main|mtx|dca)\/(\d+)\/\$?(mute|fdr)$/.exec(
		m.addr,
	);
	if (stripMatch) {
		const s = strips.get(`${stripMatch[1]}/${Number(stripMatch[2])}`);
		if (!s) return null;
		if (stripMatch[3] === "mute") {
			if (setValue !== undefined) s.mute = setValue ? 1 : 0;
			return oscSwitchReply(m.addr, s.mute);
		}
		if (setValue !== undefined) {
			s.fdr = clamp(setValue, FADER_MIN_DB, FADER_MAX_DB);
		}
		return oscFaderReply(m.addr, s.fdr);
	}

	// /ch/N/send/B/on  /aux/N/send/B/lvl など、バスへの送り
	const sendMatch = /^\/((?:ch|aux)\/\d+)\/send\/(\d+)\/(on|lvl)$/.exec(m.addr);
	if (sendMatch) {
		const send = sends.get(sendMatch[1] ?? "")?.[Number(sendMatch[2]) - 1];
		if (!send) return null;
		if (sendMatch[3] === "on") {
			if (setValue !== undefined) send.on = setValue ? 1 : 0;
			return oscSwitchReply(m.addr, send.on);
		}
		if (setValue !== undefined) {
			send.lvl = clamp(setValue, FADER_MIN_DB, FADER_MAX_DB);
		}
		return oscFaderReply(m.addr, send.lvl);
	}

	// /ch/N/main/M/on  /ch/N/main/M/lvl
	const mainMatch = /^\/ch\/(\d+)\/main\/(\d+)\/(on|lvl)$/.exec(m.addr);
	if (mainMatch) {
		const ch = Number(mainMatch[1]);
		const mi = Number(mainMatch[2]);
		const send = chState(ch)?.main[mi - 1];
		if (!send) return null;
		if (mainMatch[3] === "on") {
			if (setValue !== undefined) setMain(ch, mi, "on", setValue);
			return oscSwitchReply(m.addr, send.on);
		}
		if (setValue !== undefined) setMain(ch, mi, "lvl", setValue);
		return oscFaderReply(m.addr, send.lvl);
	}

	return null;
};

oscUdp.on("message", (msg, rinfo) => {
	const m = decodeOsc(msg);
	if (!m) {
		debug(`OSC: non-OSC packet from ${rinfo.address}:${rinfo.port}; ignored`);
		return;
	}
	debug(
		`OSC <- ${rinfo.address}:${rinfo.port} ${m.addr} ,${m.tags} ${JSON.stringify(m.args)}`,
	);
	const reply = handleOsc(m);
	if (!reply) {
		debug(`OSC: no handler for ${m.addr}`);
		return;
	}
	oscUdp.send(reply, rinfo.port, rinfo.address);
});

// ---- 状態の変更 -------------------------------------------------

const setLevel = (ch: number, db: number) => {
	const s = chState(ch);
	if (s) s.level = clamp(db, SILENT_DB, 127);
};
const setMute = (ch: number, v: number) => {
	const s = chState(ch);
	if (s) s.mute = v ? 1 : 0;
};
const setFader = (ch: number, db: number) => {
	const s = chState(ch);
	if (s) s.fdr = clamp(db, FADER_MIN_DB, FADER_MAX_DB);
};
const setMain = (ch: number, mi: number, key: "on" | "lvl", v: number) => {
	const send = chState(ch)?.main[mi - 1];
	if (!send) return;
	if (key === "on") send.on = v ? 1 : 0;
	else send.lvl = clamp(v, FADER_MIN_DB, FADER_MAX_DB);
};

const stopTalk = (ch: number) => {
	const t = talks.get(ch);
	if (!t) return;
	clearTimeout(t.timer);
	talks.delete(ch);
};

const startTalk = (ch: number, onMs: number, offMs: number, db: number) => {
	stopTalk(ch);
	const phase = (talking: boolean) => {
		setLevel(ch, talking ? db : SILENT_DB);
		const timer = setTimeout(() => phase(!talking), talking ? onMs : offMs);
		talks.set(ch, {timer, onMs, offMs, db});
	};
	phase(true);
};

// ---- コマンド ---------------------------------------------------

const COMMAND_HELP = `Commands (<ch> は 1 / 1,3 / 1-4 / all):
  level <ch> <dB>               マイク入力レベル (dBFS)。silent で無音 (-128)
  mute <ch> <on|off|1|0>        ミュート
  name <ch> <名前>              チャンネルの名前。<ch> が複数なら、名前の末尾の数字を 1 ずつ増やす
                                (例: name 1-4 HS A1 → HS A1, HS A2, HS A3, HS A4)。- で名前を消す
  name <strip> <名前>           ch 以外の名前。<strip> は aux/1 aux/1-4 のように書く
  names rij                     RTA in Japan の卓に近い名前をまとめて付ける (HS / MIC / GAME / REMOTE ...)
  fdr <ch> <dB>                 フェーダー (dB)。-oo で最下
  fdr <strip> <dB>              ch 以外のフェーダー。<strip> は bus/3 dca/1 のように書く
  main <ch> <1-4> on <on|off>   Main への送り ON/OFF
  main <ch> <1-4> lvl <dB>      Main への送りレベル
  send <strips> <buses> <dB|on|off>
                                バスへの送り。<strips> は 1-4 aux/1 のように、<buses> は 1,3 1-6 のように書く
  sends <strip>                 バスへの送りの現在値を表示
  talk <ch> <onMs> <offMs> [dB] 喋る (既定 -20 dB) / 黙る を繰り返す
  stop <ch>                     talk を止めて無音にする
  wait <ms>                     (シナリオ用) 次の行まで待つ
  status [ch]                   状態を表示 (既定: 値を変えた ch / ストリップと talk 中の ch)
  clients                       接続中のクライアントとメーター要求を表示
  help                          このヘルプ
  quit                          終了`;

const parseChannels = (spec: string | undefined): number[] | null => {
	if (!spec) return null;
	if (spec === "all")
		return Array.from({length: CHANNEL_COUNT}, (_, i) => i + 1);
	const result: number[] = [];
	for (const part of spec.split(",")) {
		const range = /^(\d+)(?:-(\d+))?$/.exec(part.trim());
		if (!range) return null;
		const from = Number(range[1]);
		const to = range[2] !== undefined ? Number(range[2]) : from;
		for (let ch = Math.min(from, to); ch <= Math.max(from, to); ch++) {
			if (ch < 1 || ch > CHANNEL_COUNT) return null;
			result.push(ch);
		}
	}
	return result;
};

const parseDb = (v: string | undefined): number | null => {
	if (v === undefined) return null;
	if (/^(silent|-?oo|-inf)$/i.test(v)) return -Infinity;
	const n = Number(v);
	return Number.isFinite(n) ? n : null;
};

const parseSwitch = (v: string | undefined): number | null => {
	if (v === undefined) return null;
	if (/^(on|1|true)$/i.test(v)) return 1;
	if (/^(off|0|false)$/i.test(v)) return 0;
	return null;
};

const describeChannel = (ch: number): string => {
	const s = chState(ch);
	if (!s) return `ch${ch}: -`;
	const t = talks.get(ch);
	const main = s.main
		.map((m, i) => `M${i + 1}:${m.on ? "on" : "off"}/${formatDb(m.lvl)}`)
		.join(" ");
	return [
		`ch${ch}`,
		s.name ? `"${s.name}"` : "",
		`level=${s.level <= SILENT_DB ? "silent" : s.level.toFixed(1)}`,
		`mute=${s.mute ? "on" : "off"}`,
		`fdr=${formatDb(s.fdr)}`,
		main,
		t ? `talk(${t.onMs}/${t.offMs}ms @${t.db}dB)` : "",
	]
		.filter(Boolean)
		.join(" ");
};

const isDefault = (ch: number): boolean => {
	const s = chState(ch);
	return (
		!!s &&
		!talks.has(ch) &&
		s.name === "" &&
		s.level <= SILENT_DB &&
		s.mute === 0 &&
		s.fdr <= FADER_MIN_DB &&
		s.main.every((m) => m.on === 1 && m.lvl === 0)
	);
};

// `names rij` で付ける名前。RTA in Japan の卓 (2026 年冬の実機) に合わせる。
// audio-config の卓プリセットの既定値
// (A 卓: 走者 ch 1-4 / 解説 5-6 / ゲーム 25-28、B 卓: 走者 13-16 / 解説 17-18 / ゲーム 29-32)
// と同じ並び。リモートのゲーム音は aux 1-8 にまとめてある
const RIJ_NAMES = [
	"1-4 HS A1",
	"5-6 MIC A5",
	"7-12 REMOTE MIC A1",
	"13-16 HS B1",
	"17-18 MIC B5",
	"19-24 REMOTE MIC B1",
	"25-28 GAME A1",
	"29-32 GAME B1",
	"33 MUSIC",
	"34 CROWD",
	"35 MAIN OBS",
	"36 TEST",
	"38-39 STAGE TALKBACK",
	"40 TALKBACK",
	"aux/1-4 REMOTE A1",
	"aux/5-8 REMOTE B1",
];

// `aux/1-4` のような ch 以外のストリップの範囲。当てはまらなければ null
const parseStripRange = (spec: string | undefined): StripState[] | null => {
	const m = /^(aux|bus|main|mtx|dca)\/(\d+)(?:-(\d+))?$/.exec(spec ?? "");
	if (!m) return null;
	const from = Number(m[2]);
	const to = m[3] !== undefined ? Number(m[3]) : from;
	const result: StripState[] = [];
	for (let n = Math.min(from, to); n <= Math.max(from, to); n++) {
		const s = strips.get(`${m[1]}/${n}`);
		if (!s) return null;
		result.push(s);
	}
	return result;
};

type CommandResult = {ok: boolean; message?: string; waitMs?: number};

const runCommand = (line: string): CommandResult => {
	const words = line.replace(/#.*/, "").trim().split(/\s+/).filter(Boolean);
	const [cmd, ...rest] = words;
	if (!cmd) return {ok: true};
	const fail = (msg: string): CommandResult => ({ok: false, message: msg});
	const chs = () => parseChannels(rest[0]);

	switch (cmd.toLowerCase()) {
		case "level": {
			const list = chs();
			const db = parseDb(rest[1]);
			if (!list || db === null) return fail("usage: level <ch> <dB|silent>");
			for (const ch of list) {
				stopTalk(ch);
				setLevel(ch, db);
			}
			return {ok: true};
		}
		case "mute": {
			const list = chs();
			const v = parseSwitch(rest[1]);
			if (!list || v === null) return fail("usage: mute <ch> <on|off>");
			for (const ch of list) setMute(ch, v);
			return {ok: true};
		}
		case "name": {
			const list = parseStripRange(rest[0]) ?? chs()?.map(chState);
			const base = rest.slice(1).join(" ");
			if (!list || !base) return fail("usage: name <ch|strip> <name|->");
			// 末尾の数字を、ストリップごとに 1 ずつ増やす
			const numbered = /^(.*?)(\d+)$/.exec(base);
			list.forEach((s, i) => {
				if (!s) return;
				s.name =
					base === "-"
						? ""
						: (list.length > 1 && numbered
								? `${numbered[1]}${Number(numbered[2]) + i}`
								: base
							).slice(0, 16);
			});
			return {ok: true};
		}
		case "names": {
			if (rest[0] !== "rij") return fail("usage: names rij");
			for (const line of RIJ_NAMES) runCommand(`name ${line}`);
			return {ok: true};
		}
		case "fdr":
		case "fader": {
			const db = parseDb(rest[1]);
			const strip = strips.get(rest[0] ?? "");
			if (strip && db !== null) {
				strip.fdr = clamp(db, FADER_MIN_DB, FADER_MAX_DB);
				return {ok: true};
			}
			const list = chs();
			if (!list || db === null) {
				return fail("usage: fdr <ch|strip> <dB|-oo>");
			}
			for (const ch of list) setFader(ch, db);
			return {ok: true};
		}
		case "main": {
			const list = chs();
			const mi = Number(rest[1]);
			const key = rest[2];
			if (!list || !(mi >= 1 && mi <= MAIN_COUNT)) {
				return fail("usage: main <ch> <1-4> on <on|off> | lvl <dB>");
			}
			if (key === "on") {
				const v = parseSwitch(rest[3]);
				if (v === null) return fail("usage: main <ch> <1-4> on <on|off>");
				for (const ch of list) setMain(ch, mi, "on", v);
			} else if (key === "lvl") {
				const db = parseDb(rest[3]);
				if (db === null) return fail("usage: main <ch> <1-4> lvl <dB>");
				for (const ch of list) setMain(ch, mi, "lvl", db);
			} else {
				return fail("usage: main <ch> <1-4> on <on|off> | lvl <dB>");
			}
			return {ok: true};
		}
		case "send": {
			const auxes = /^aux\/(.+)$/.exec(rest[0] ?? "");
			const names = auxes
				? parseChannels(auxes[1])?.map((n) => `aux/${n}`)
				: chs()?.map((n) => `ch/${n}`);
			const buses = parseChannels(rest[1]);
			const on = /^(on|off)$/i.test(rest[2] ?? "")
				? parseSwitch(rest[2])
				: null;
			const db = on === null ? parseDb(rest[2]) : null;
			const list = names?.flatMap((name) =>
				(buses ?? []).map((bus) => sends.get(name)?.[bus - 1]),
			);
			if (!list?.length || list.includes(undefined) || (on ?? db) === null) {
				return fail("usage: send <strips> <buses 1-16> <dB|on|off>");
			}
			for (const send of list) {
				if (!send) continue;
				if (on !== null) send.on = on;
				if (db !== null) send.lvl = clamp(db, FADER_MIN_DB, FADER_MAX_DB);
			}
			return {ok: true};
		}
		case "sends": {
			const name = /^\d+$/.test(rest[0] ?? "") ? `ch/${rest[0]}` : rest[0];
			const list = sends.get(name ?? "");
			if (!list) return fail("usage: sends <strip>");
			return {
				ok: true,
				message: `${name} ${list
					.map((x, i) => `B${i + 1}:${x.on ? "on" : "off"}/${formatDb(x.lvl)}`)
					.join(" ")}`,
			};
		}
		case "talk": {
			const list = chs();
			const onMs = Number(rest[1]);
			const offMs = Number(rest[2]);
			const db = rest[3] !== undefined ? parseDb(rest[3]) : -20;
			if (!list || !(onMs > 0) || !(offMs > 0) || db === null) {
				return fail("usage: talk <ch> <onMs> <offMs> [dB]");
			}
			for (const ch of list) startTalk(ch, onMs, offMs, db);
			return {ok: true};
		}
		case "stop": {
			const list = chs();
			if (!list) return fail("usage: stop <ch>");
			for (const ch of list) {
				stopTalk(ch);
				setLevel(ch, SILENT_DB);
			}
			return {ok: true};
		}
		case "wait":
		case "sleep": {
			const ms = Number(rest[0]);
			if (!(ms >= 0)) return fail("usage: wait <ms>");
			return {ok: true, waitMs: ms};
		}
		case "status":
		case "show": {
			const list =
				rest[0] !== undefined
					? chs()
					: Array.from({length: CHANNEL_COUNT}, (_, i) => i + 1).filter(
							(ch) => !isDefault(ch),
						);
			if (!list) return fail("usage: status [ch]");
			// ch 指定がないときは、値を変えた ch 以外のストリップも出す
			const changedStrips =
				rest[0] !== undefined
					? []
					: [...strips]
							.filter(([, st]) => st.mute !== 0 || st.fdr > FADER_MIN_DB)
							.map(
								([name, st]) =>
									`${name} mute=${st.mute ? "on" : "off"} fdr=${formatDb(st.fdr)}`,
							);
			const lines = [...list.map(describeChannel), ...changedStrips];
			if (lines.length === 0) {
				return {
					ok: true,
					message: "all channels are at defaults (silent, fader -oo)",
				};
			}
			return {ok: true, message: lines.join("\n")};
		}
		case "clients": {
			if (clients.size === 0) return {ok: true, message: "no TCP clients"};
			const lines: string[] = [];
			for (const c of clients) {
				const host = METER_HOST ?? peerHost(c.sock);
				const port = METER_PORT ?? c.declaredPort ?? DEFAULT_METER_PORT;
				lines.push(`${c.name} -> meters to ${host}:${port}`);
				for (const [id, req] of c.requests) {
					lines.push(`  report ${id}: [${describeItems(req.items)}]`);
				}
			}
			return {ok: true, message: lines.join("\n")};
		}
		case "help":
		case "?":
			return {ok: true, message: COMMAND_HELP};
		case "quit":
		case "exit":
			void shutdown(0);
			return {ok: true};
		default:
			return fail(`unknown command "${cmd}" (type help)`);
	}
};

const printResult = (r: CommandResult, source: string) => {
	if (r.message) (r.ok ? console.log : console.error)(r.message);
	if (!r.ok) log(`(${source})`);
};

// ---- シナリオ ---------------------------------------------------

let scenarioTimer: NodeJS.Timeout | null = null;

const runScenario = (file: string, loop: boolean) => {
	let lines: string[];
	try {
		lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
	} catch (e) {
		console.error(`cannot read scenario ${file}: ${(e as Error).message}`);
		process.exit(2);
	}
	let i = 0;
	const step = () => {
		scenarioTimer = null;
		while (i < lines.length) {
			const line = lines[i++] ?? "";
			const r = runCommand(line);
			if (r.message || !r.ok) printResult(r, `${file}:${i}`);
			if (r.waitMs !== undefined) {
				scenarioTimer = setTimeout(step, r.waitMs);
				return;
			}
		}
		if (loop) {
			i = 0;
			// wait のないシナリオで busy loop にならないよう 1 tick 空ける
			scenarioTimer = setTimeout(step, 10);
		} else {
			log(`scenario ${file} finished`);
		}
	};
	log(`scenario ${file}${loop ? " (loop)" : ""}`);
	step();
};

// ---- 起動と終了 -------------------------------------------------

let meterTimer: NodeJS.Timeout | null = null;
let rl: readline.Interface | null = null;
let shuttingDown = false;

const closeSocket = (s: dgram.Socket) =>
	new Promise<void>((resolve) => {
		try {
			s.close(() => resolve());
		} catch {
			resolve(); // bind 前 / close 済み
		}
	});

async function shutdown(code: number): Promise<void> {
	if (shuttingDown) return;
	shuttingDown = true;
	log("shutting down");
	if (meterTimer) clearInterval(meterTimer);
	if (scenarioTimer) clearTimeout(scenarioTimer);
	for (const ch of [...talks.keys()]) stopTalk(ch);
	rl?.close();
	for (const c of clients) c.sock.destroy();
	clients.clear();
	await Promise.all([
		new Promise<void>((resolve) => tcpServer.close(() => resolve())),
		closeSocket(oscUdp),
		closeSocket(meterUdp),
	]);
	log("sockets closed");
	process.exit(code);
}

for (const sig of ["SIGINT", "SIGTERM"] as const) {
	process.on(sig, () => void shutdown(0));
}

const listenTcp = () =>
	new Promise<void>((resolve) => tcpServer.listen(TCP_PORT, BIND, resolve));
const bindOsc = () =>
	new Promise<void>((resolve) => oscUdp.bind(OSC_PORT, BIND, resolve));

const main = async () => {
	await Promise.all([listenTcp(), bindOsc()]);
	log(`native protocol (meters) on tcp://${BIND}:${TCP_PORT}`);
	log(`OSC on udp://${BIND}:${OSC_PORT}`);
	log(
		`meters -> ${METER_HOST ?? "<TCP peer>"}:${METER_PORT ?? `<declared port, default ${DEFAULT_METER_PORT}>`} every ${INTERVAL_MS}ms`,
	);
	meterTimer = setInterval(sendMeters, INTERVAL_MS);

	for (const line of opts.exec ?? []) printResult(runCommand(line), "--exec");
	if (opts.scenario) runScenario(opts.scenario, opts.loop ?? false);

	rl = readline.createInterface({
		input: process.stdin,
		output: process.stdout,
		terminal: process.stdin.isTTY,
	});
	rl.on("line", (line) => {
		const r = runCommand(line);
		if (r.waitMs !== undefined) {
			console.error("wait is only meaningful in --scenario files");
		}
		printResult(r, "stdin");
	});
	// TTY で Ctrl-D なら終了。パイプやバックグラウンド実行で標準入力が閉じても動き続ける
	rl.on("close", () => {
		rl = null;
		if (process.stdin.isTTY) void shutdown(0);
	});
	log('ready. type "help" for commands');
};

void main();
