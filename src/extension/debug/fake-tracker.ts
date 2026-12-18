// 寄付 tracker の疑似サーバー (開発・動作確認用)
//
// src/extension/tracker.ts が使う範囲だけを再現する:
//   - GET /search?type=event|run|runner|bid|bidtarget|donation[&event=N]
//     (tracker.ts は 10 秒ごとにこれを読む)
//   - WebSocket (パスは何でもよい。cfg では /ws にする) で寄付ごとに
//     {"amount": <金額>, "new_total": <総額>} を送る
//   - 寄付は自動で流れる。ほかに標準入力のコマンドで寄付や入札を入れられる
//
// データ:
//   - 既定では、架空のイベント (ラン 8 本、入札 4 つ) を使う
//   - --from を付けると、本物の tracker からラン・走者・入札を起動時に 1 回だけ写し取る。
//     金額は 0 から始める (開催前の確認用)。本物の tracker に書き込むことはない
//
// 起動:
//   npx tsx src/extension/debug/fake-tracker.ts [options]
//   npx tsx src/extension/debug/fake-tracker.ts --help
//
// 依存パッケージを使わないので、Node.js 23.6 以降なら node で直接も実行できる。
// 使い方は docs/tracker.md の「疑似サーバー」を参照。

import http from "node:http";
import crypto from "node:crypto";
import readline from "node:readline";
import {parseArgs} from "node:util";
import type {Duplex} from "node:stream";

const USAGE = `Usage: npx tsx src/extension/debug/fake-tracker.ts [options]

Options:
  --port <port>          待ち受けポート (既定 8080)
  --event <pk>           イベントの pk (既定 1。cfg の tracker.event と合わせる)
  --from <url>           本物の tracker (例 https://tracker.example.com) から
                         ラン・走者・入札を写し取る。--event のイベントを読む
  --keep-totals          --from のとき、入札の金額を 0 に戻さずそのまま使う
  --interval <min-max>   自動の寄付の間隔 (秒、既定 10-40)
  --no-auto              自動の寄付を止めた状態で始める
  -v, --verbose          受けたリクエストをすべて表示する
  -h, --help             このヘルプを表示する

環境変数 FAKE_TRACKER_FROM / FAKE_TRACKER_EVENT でも --from / --event を指定できる。
`;

const {values: opts} = (() => {
	try {
		return parseArgs({
			options: {
				port: {type: "string", default: "8080"},
				event: {type: "string"},
				from: {type: "string"},
				"keep-totals": {type: "boolean", default: false},
				interval: {type: "string", default: "10-40"},
				"no-auto": {type: "boolean", default: false},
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

const PORT = Number(opts.port);
const EVENT_PK = Number(opts.event ?? process.env["FAKE_TRACKER_EVENT"] ?? 1);
const FROM = (opts.from ?? process.env["FAKE_TRACKER_FROM"] ?? "").trim();
if (!Number.isInteger(PORT) || !Number.isInteger(EVENT_PK)) {
	console.error("--port / --event must be integers");
	process.exit(2);
}

const log = (msg: string) => console.log(`[fake-tracker] ${msg}`);
const debug = (msg: string) => {
	if (opts.verbose) log(msg);
};

// ---- データ ------------------------------------------------------

// tracker の /search が返す 1 件。tracker.ts は fields の一部しか見ない
type Row = {model: string; pk: number; fields: Record<string, unknown>};

type State = {
	event: Row;
	runs: Row[];
	runners: Row[];
	bids: Row[]; // 入札 (親) とチャレンジ (istarget かつ goal あり)
	targets: Row[]; // 入札の選択肢 (parent あり)
	donations: Row[];
};

const num = (v: unknown) => Number(v ?? 0) || 0;

const sampleState = (): State => {
	const runners = [
		"走者 A",
		"走者 B",
		"走者 C",
		"走者 D",
		"走者 E",
		"走者 F",
		"走者 G",
		"走者 H",
		"走者 I",
		"走者 J",
	].map((name, i) => ({
		model: "tracker.runner",
		pk: 101 + i,
		fields: {
			name,
			twitter: `runner_${String.fromCharCode(97 + i)}`,
			twitch: `runner_${String.fromCharCode(97 + i)}`,
			youtube: "",
			nico: "",
			public: name,
		},
	}));
	const runDefs: [string, string, string, number, string, string, number[]][] =
		[
			["サンプル アクション", "Any%", "PC", 2015, "0:25:00", "0:10:00", [101]],
			[
				"サンプル RPG",
				"Any% Glitchless",
				"SFC",
				1995,
				"1:40:00",
				"0:10:00",
				[102],
			],
			[
				"サンプル パズル",
				"全ステージ",
				"Switch",
				2020,
				"0:30:00",
				"0:10:00",
				[103, 104],
			],
			[
				"サンプル レース",
				"全コース",
				"N64",
				1998,
				"0:45:00",
				"0:15:00",
				[105, 106, 107],
			],
			[
				"サンプル シューティング",
				"1 周",
				"AC",
				1990,
				"0:20:00",
				"0:10:00",
				[108],
			],
			[
				"サンプル アドベンチャー",
				"Any%",
				"PS4",
				2017,
				"1:10:00",
				"0:10:00",
				[109],
			],
			[
				"サンプル プラットフォーマー",
				"100%",
				"GBA",
				2003,
				"0:55:00",
				"0:10:00",
				[110, 101],
			],
			["サンプル 格闘", "アーケード", "PS2", 2004, "0:15:00", "0:10:00", [102]],
		];
	const runs = runDefs.map(
		([name, category, console_, year, runTime, setupTime, runnerPks], i) => ({
			model: "tracker.speedrun",
			pk: 201 + i,
			fields: {
				event: EVENT_PK,
				name,
				display_name: `${name} ${category}`,
				twitch_name: name,
				console: console_,
				category,
				release_year: year,
				run_time: runTime,
				setup_time: setupTime,
				order: i + 1,
				runners: runnerPks,
			},
		}),
	);
	const runOf = (order: number) => runs[order - 1]!.fields;
	// goal があるものはチャレンジ (istarget かつ goal > 0)、ないものは選択肢のある入札
	const bid = (
		pk: number,
		order: number,
		name: string,
		goal: number | null = null,
	) => ({
		model: "tracker.bid",
		pk,
		fields: {
			event: EVENT_PK,
			name,
			state: "OPENED",
			istarget: goal !== null,
			goal,
			parent: null as number | null,
			total: 0,
			count: 0,
			speedrun__name: runOf(order)["name"],
			speedrun__order: order,
		},
	});
	const bids: Row[] = [
		bid(301, 2, "主人公の名前"),
		bid(302, 4, "使用するキャラクター"),
		bid(303, 3, "目隠しで 1 ステージ", 50000),
		bid(304, 6, "追加カテゴリ", 100000),
	];
	const targetDefs: [number, number, string][] = [
		[311, 301, "あああ"],
		[312, 301, "ああああ"],
		[313, 301, "RTA"],
		[321, 302, "キャラ 1"],
		[322, 302, "キャラ 2"],
		[323, 302, "キャラ 3"],
	];
	const targets = targetDefs.map(([pk, parent, name]) => {
		const p = bids.find((b) => b.pk === parent)!;
		return {
			model: "tracker.bid",
			pk,
			fields: {
				...p.fields,
				name,
				istarget: true,
				goal: null,
				parent,
				total: 0,
				count: 0,
			},
		};
	});
	return {
		event: {
			model: "tracker.event",
			pk: EVENT_PK,
			fields: {
				short: "practice",
				name: "RTA in Japan (練習用)",
				amount: 0,
				count: 0,
			},
		},
		runs,
		runners,
		bids,
		targets,
		donations: [],
	};
};

const fetchState = async (from: string): Promise<State> => {
	const get = async (type: string): Promise<Row[]> => {
		const url = new URL("/search", from);
		url.searchParams.set("type", type);
		if (type !== "event") url.searchParams.set("event", String(EVENT_PK));
		const res = await fetch(url, {signal: AbortSignal.timeout(15_000)});
		if (!res.ok) throw new Error(`${url.href}: HTTP ${res.status}`);
		return (await res.json()) as Row[];
	};
	const [events, runs, runners, bids, targets] = await Promise.all([
		get("event"),
		get("run"),
		get("runner"),
		get("bid"),
		get("bidtarget"),
	]);
	const event = events.find((e) => e.pk === EVENT_PK);
	if (!event) throw new Error(`event ${EVENT_PK} not found at ${from}`);
	const state: State = {
		event: {...event, fields: {...event.fields, amount: 0, count: 0}},
		runs,
		runners,
		bids,
		targets,
		donations: [],
	};
	if (!opts["keep-totals"]) {
		for (const b of [...state.bids, ...state.targets]) {
			b.fields["total"] = 0;
			b.fields["count"] = 0;
		}
	}
	return state;
};

let initial: State = sampleState();
let state: State = structuredClone(initial);
let nextDonationPk = 1;

// ---- 寄付 --------------------------------------------------------

const DONORS = [
	"たろう",
	"はなこ",
	"RTA 好き",
	"通りすがり",
	"毎年見てます",
	"ねこ",
	"いぬ",
	"深夜勢",
];
const COMMENTS = [
	"いつも楽しく見ています！",
	"走者さん頑張ってください",
	"初見です。すごい…",
	"解説がわかりやすくて助かります",
	"今年も開催ありがとうございます",
	"記録更新いけるぞ！",
	"このゲーム昔遊んでました。懐かしい",
	"運営のみなさんお疲れさまです",
	"少しですが寄付します",
	"ナイスラン！",
];
const AMOUNTS = [
	100, 300, 500, 500, 1000, 1000, 1000, 2000, 3000, 5000, 10000, 30000,
];

const pick = <T>(a: readonly T[]): T =>
	a[Math.floor(Math.random() * a.length)]!;

// 寄付を足せる入札 (選択肢か、チャレンジ)。どちらも親かそれ自身が OPENED のもの
const openBidTargets = () => [
	...state.targets.filter((t) => {
		const parent = state.bids.find((b) => b.pk === t.fields["parent"]);
		return parent?.fields["state"] === "OPENED";
	}),
	...state.bids.filter(
		(b) =>
			b.fields["state"] === "OPENED" &&
			b.fields["istarget"] &&
			num(b.fields["goal"]) > 0,
	),
];

const addToBid = (pk: number, amount: number) => {
	const target =
		state.targets.find((t) => t.pk === pk) ??
		state.bids.find((b) => b.pk === pk);
	if (!target) return null;
	target.fields["total"] = num(target.fields["total"]) + amount;
	target.fields["count"] = num(target.fields["count"]) + 1;
	const parent = state.bids.find((b) => b.pk === target.fields["parent"]);
	if (parent) {
		parent.fields["total"] = num(parent.fields["total"]) + amount;
		parent.fields["count"] = num(parent.fields["count"]) + 1;
	}
	return target;
};

const donate = (o: {
	amount: number;
	donor: string | null;
	comment: string;
	bidPk?: number | null;
}) => {
	const ev = state.event.fields;
	ev["amount"] = num(ev["amount"]) + o.amount;
	ev["count"] = num(ev["count"]) + 1;
	const pk = nextDonationPk++;
	state.donations.push({
		model: "tracker.donation",
		pk,
		fields: {
			event: EVENT_PK,
			amount: o.amount,
			comment: o.comment,
			commentstate: o.comment ? "APPROVED" : "ABSENT",
			readstate: "PENDING",
			transactionstate: "COMPLETED",
			currency: "JPY",
			timereceived: new Date().toISOString(),
			donor__public: o.donor ?? "(匿名)",
		},
	});
	const bid = o.bidPk != null ? addToBid(o.bidPk, o.amount) : null;
	broadcast(JSON.stringify({amount: o.amount, new_total: num(ev["amount"])}));
	log(
		`donation #${pk}: ${o.amount} by ${o.donor ?? "(匿名)"}` +
			(bid ? ` -> bid ${bid.pk} "${bid.fields["name"]}"` : "") +
			(o.comment ? ` "${o.comment}"` : "") +
			` / total ${num(ev["amount"])}`,
	);
};

const randomDonation = () => {
	const targets = openBidTargets();
	donate({
		amount: pick(AMOUNTS),
		donor: Math.random() < 0.2 ? null : pick(DONORS),
		comment: Math.random() < 0.6 ? pick(COMMENTS) : "",
		bidPk: targets.length > 0 && Math.random() < 0.4 ? pick(targets).pk : null,
	});
};

// ---- 自動の寄付 ------------------------------------------------

const parseInterval = (s: string) => {
	const m = /^(\d+(?:\.\d+)?)(?:-(\d+(?:\.\d+)?))?$/.exec(s.trim());
	if (!m) return null;
	const min = Number(m[1]);
	const max = m[2] !== undefined ? Number(m[2]) : min;
	return min > 0 && max >= min ? {min, max} : null;
};

let interval = parseInterval(opts.interval) ?? {min: 10, max: 40};
let auto = !opts["no-auto"];
let autoTimer: NodeJS.Timeout | null = null;

const scheduleAuto = () => {
	if (autoTimer) clearTimeout(autoTimer);
	autoTimer = null;
	if (!auto) return;
	const sec = interval.min + Math.random() * (interval.max - interval.min);
	autoTimer = setTimeout(() => {
		randomDonation();
		scheduleAuto();
	}, sec * 1000);
};

// ---- WebSocket (送るだけの最小実装) -----------------------------

const sockets = new Set<Duplex>();

const frame = (opcode: number, payload: Buffer) => {
	const len = payload.length;
	const head =
		len < 126
			? Buffer.from([0x80 | opcode, len])
			: len < 65536
				? Buffer.from([0x80 | opcode, 126, len >> 8, len & 0xff])
				: (() => {
						const b = Buffer.alloc(10);
						b[0] = 0x80 | opcode;
						b[1] = 127;
						b.writeBigUInt64BE(BigInt(len), 2);
						return b;
					})();
	return Buffer.concat([head, payload]);
};

const broadcast = (text: string) => {
	const data = frame(0x1, Buffer.from(text));
	for (const s of sockets) s.write(data);
};

// クライアントからのフレームは close と ping だけを扱う (それ以外は読み捨てる)
const handleIncoming = (socket: Duplex) => {
	let buf = Buffer.alloc(0);
	socket.on("data", (chunk: Buffer) => {
		buf = Buffer.concat([buf, chunk]);
		while (buf.length >= 2) {
			const opcode = buf[0]! & 0x0f;
			const masked = (buf[1]! & 0x80) !== 0;
			let len = buf[1]! & 0x7f;
			let off = 2;
			if (len === 126) {
				if (buf.length < 4) return;
				len = buf.readUInt16BE(2);
				off = 4;
			} else if (len === 127) {
				if (buf.length < 10) return;
				len = Number(buf.readBigUInt64BE(2));
				off = 10;
			}
			const maskOff = off;
			if (masked) off += 4;
			if (buf.length < off + len) return;
			const payload = Buffer.from(buf.subarray(off, off + len));
			if (masked) {
				for (let i = 0; i < payload.length; i++) {
					payload[i] = payload[i]! ^ buf[maskOff + (i % 4)]!;
				}
			}
			buf = buf.subarray(off + len);
			if (opcode === 0x8) {
				socket.end(frame(0x8, payload.subarray(0, 2)));
				return;
			}
			if (opcode === 0x9) socket.write(frame(0xa, payload));
		}
	});
};

// ---- HTTP ------------------------------------------------------

const search = (type: string | null): Row[] | null => {
	switch (type) {
		case "event":
			return [state.event];
		case "run":
			return state.runs;
		case "runner":
			return state.runners;
		case "bid":
			return state.bids;
		case "bidtarget":
			return state.targets;
		case "donation":
			return state.donations;
		default:
			return null;
	}
};

const server = http.createServer((req, res) => {
	const url = new URL(req.url ?? "/", "http://localhost");
	debug(
		`${req.method} ${url.pathname}${url.search} from ${req.socket.remoteAddress}`,
	);
	if (req.method === "GET" && url.pathname.replace(/\/$/, "") === "/search") {
		const rows = search(url.searchParams.get("type"));
		if (rows) {
			res.writeHead(200, {"content-type": "application/json; charset=utf-8"});
			res.end(JSON.stringify(rows));
			return;
		}
	}
	res.writeHead(404, {"content-type": "text/plain"});
	res.end("not found\n");
});

server.on("upgrade", (req, socket) => {
	const key = req.headers["sec-websocket-key"];
	if (
		typeof key !== "string" ||
		req.headers.upgrade?.toLowerCase() !== "websocket"
	) {
		socket.end("HTTP/1.1 400 Bad Request\r\n\r\n");
		return;
	}
	const accept = crypto
		.createHash("sha1")
		.update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")
		.digest("base64");
	socket.write(
		"HTTP/1.1 101 Switching Protocols\r\n" +
			"Upgrade: websocket\r\nConnection: Upgrade\r\n" +
			`Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
	);
	const name = `${req.socket.remoteAddress}:${req.socket.remotePort}`;
	sockets.add(socket);
	log(`websocket connected: ${name} (${req.url})`);
	handleIncoming(socket);
	const drop = () => {
		if (sockets.delete(socket)) log(`websocket disconnected: ${name}`);
	};
	socket.on("close", drop);
	socket.on("error", drop);
});

// ---- コマンド --------------------------------------------------

const HELP = `commands:
  donate <金額> [コメント]          寄付する (名前は適当に付く)
  anon <金額> [コメント]            匿名で寄付する
  bid <pk> <金額> [コメント]        入札の選択肢 / チャレンジに寄付する
  bids                              入札の一覧 (pk、状態、金額)
  open <pk|all> / close <pk|all>    入札を受付中 (OPENED) / 締切 (CLOSED) にする
  total <金額>                      総額を書き換える (寄付は増えない)
  auto <on|off>                     自動の寄付
  interval <秒> | <最小-最大>       自動の寄付の間隔
  status                            状態を表示
  reset                             起動したときの状態に戻す
  help                              このヘルプ
  quit                              終了`;

const parseAmount = (s: string | undefined) => {
	const n = Number(s);
	return Number.isFinite(n) && n > 0 ? n : null;
};

const setBidState = (spec: string | undefined, value: "OPENED" | "CLOSED") => {
	const parents = state.bids;
	const list =
		spec === "all" ? parents : parents.filter((b) => String(b.pk) === spec);
	if (list.length === 0) return `no bid "${spec ?? ""}"`;
	for (const b of list) {
		b.fields["state"] = value;
		for (const t of state.targets)
			if (t.fields["parent"] === b.pk) t.fields["state"] = value;
	}
	return `${list.length} bid(s) ${value}`;
};

const describeBids = () => {
	const lines: string[] = [];
	for (const b of state.bids) {
		const f = b.fields;
		const goal = num(f["goal"]);
		lines.push(
			`${b.pk} [${f["state"]}] #${f["speedrun__order"]} ${f["speedrun__name"]} / ${f["name"]}: ` +
				(goal > 0 ? `${num(f["total"])} / ${goal}` : `${num(f["total"])}`),
		);
		for (const t of state.targets.filter((t) => t.fields["parent"] === b.pk)) {
			lines.push(`    ${t.pk} ${t.fields["name"]}: ${num(t.fields["total"])}`);
		}
	}
	return lines.join("\n") || "(no bids)";
};

const runCommand = (line: string): string | null => {
	const [cmd, ...rest] = line.trim().split(/\s+/).filter(Boolean);
	if (!cmd) return null;
	switch (cmd.toLowerCase()) {
		case "donate":
		case "anon": {
			const amount = parseAmount(rest[0]);
			if (!amount) return `usage: ${cmd} <金額> [コメント]`;
			donate({
				amount,
				donor: cmd === "anon" ? null : pick(DONORS),
				comment: rest.slice(1).join(" "),
			});
			return null;
		}
		case "bid": {
			const pk = Number(rest[0]);
			const amount = parseAmount(rest[1]);
			if (!Number.isInteger(pk) || !amount)
				return "usage: bid <pk> <金額> [コメント]";
			if (!openBidTargets().some((t) => t.pk === pk)) {
				return `bid ${pk} is not an open target / challenge (see "bids")`;
			}
			donate({
				amount,
				donor: pick(DONORS),
				comment: rest.slice(2).join(" "),
				bidPk: pk,
			});
			return null;
		}
		case "bids":
			return describeBids();
		case "open":
			return setBidState(rest[0], "OPENED");
		case "close":
			return setBidState(rest[0], "CLOSED");
		case "total": {
			const amount = Number(rest[0]);
			if (!Number.isFinite(amount) || amount < 0) return "usage: total <金額>";
			state.event.fields["amount"] = amount;
			return `total ${amount}`;
		}
		case "auto":
			if (rest[0] !== "on" && rest[0] !== "off") return "usage: auto <on|off>";
			auto = rest[0] === "on";
			scheduleAuto();
			return `auto ${auto ? "on" : "off"}`;
		case "interval": {
			const iv = parseInterval(rest[0] ?? "");
			if (!iv) return "usage: interval <秒> | <最小-最大>";
			interval = iv;
			scheduleAuto();
			return `interval ${iv.min}-${iv.max}s`;
		}
		case "status":
			return [
				`event ${EVENT_PK} "${state.event.fields["name"]}"${FROM ? ` (from ${FROM})` : ""}`,
				`total ${num(state.event.fields["amount"])} / ${state.donations.length} donations`,
				`runs ${state.runs.length} / runners ${state.runners.length} / bids ${state.bids.length} / targets ${state.targets.length}`,
				`auto ${auto ? "on" : "off"} (${interval.min}-${interval.max}s) / websocket clients ${sockets.size}`,
			].join("\n");
		case "reset":
			state = structuredClone(initial);
			nextDonationPk = 1;
			return "reset";
		case "help":
			return HELP;
		case "quit":
		case "exit":
			shutdown();
			return null;
		default:
			return `unknown command "${cmd}" (help で一覧)`;
	}
};

// ---- 起動と終了 -------------------------------------------------

const shutdown = () => {
	if (autoTimer) clearTimeout(autoTimer);
	for (const s of sockets) s.end(frame(0x8, Buffer.from([0x03, 0xe9])));
	server.close(() => process.exit(0));
	setTimeout(() => process.exit(0), 1000).unref();
};

for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, shutdown);

const main = async () => {
	if (FROM) {
		try {
			initial = await fetchState(FROM);
			log(`copied event ${EVENT_PK} from ${FROM}`);
		} catch (e) {
			log(
				`could not copy from ${FROM}: ${(e as Error).message}; using sample data`,
			);
		}
	}
	state = structuredClone(initial);
	server.listen(PORT, () => {
		log(
			`listening on http://0.0.0.0:${PORT} (GET /search, WebSocket on any path)`,
		);
		log(runCommand("status") ?? "");
		log('ready. type "help" for commands');
	});
	scheduleAuto();

	const rl = readline.createInterface({
		input: process.stdin,
		output: process.stdout,
		terminal: process.stdin.isTTY,
	});
	rl.on("line", (line) => {
		const out = runCommand(line);
		if (out) console.log(out);
	});
	// TTY で Ctrl-D なら終了。パイプやバックグラウンド実行で標準入力が閉じても動き続ける
	rl.on("close", () => {
		if (process.stdin.isTTY) shutdown();
	});
};

void main();
