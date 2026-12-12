// OBS (obs-websocket v5) の疑似サーバー (開発・動作確認用)
//
// src/extension/obs.ts が使う範囲だけを再現する:
//   - 接続 (Hello → Identify → Identified)。認証はなし (パスワードは何でも通る)。
//     メッセージは MessagePack (obs-websocket-js の既定) と JSON のどちらでも受ける
//   - GetCurrentProgramScene / SetCurrentProgramScene / GetCurrentSceneTransition
//   - GetSceneItemId / SetSceneItemEnabled (カメラのシーンで映す卓を切り替える用)
//   - GetSceneTransitionList / GetSceneSceneTransitionOverride /
//     SetSceneSceneTransitionOverride (シーンごとのトランジションの上書き)
//   - GetRecordStatus / StartRecord / StopRecord (自動録画用)
//   - イベント CurrentProgramSceneChanged / SceneTransitionStarted / SceneTransitionEnded /
//     SceneTransitionVideoEnded / RecordStateChanged
//   - トランジションはフェード (時間あり)・カット・スティンガー (切替点と映像の長さ) を選べる
//
// 起動:
//   npx tsx src/extension/debug/fake-obs.ts [options]
//   npx tsx src/extension/debug/fake-obs.ts --help
//
// 起動中は標準入力からコマンドでシーンやトランジションを変えられる (help で一覧)。
// 使い方は docs/scene-switch.md の「実機なしで動かす」を参照。

import readline from "node:readline";
import {parseArgs} from "node:util";
import {WebSocketServer, type WebSocket} from "ws";
// obs-websocket-js が依存しているので、追加でインストールしなくても入っている
import {decode, encode} from "@msgpack/msgpack";

const USAGE = `Usage: npx tsx src/extension/debug/fake-obs.ts [options]

Options:
  --port <port>        待ち受けポート (既定 4455)
  --scenes <a,b,...>   シーン名をカンマ区切りで (既定 "Setup,Game A,Game B,動画再生,Camera Only,Credit,Last(告知")
  --items <spec>       シーンの中のソース (既定 "Camera Only:INPUT - Game A,INPUT - Game B")
                       "<シーン>:<ソース>,<ソース>" の形で、; で区切って複数書ける。
                       最初のソースだけが表示された状態で始まる
  --transition <spec>  トランジション (既定 "fade 500")
                         fade <ms>                 フェード
                         cut                       カット
                         stinger <切替点ms> <長さms>  スティンガー
  -v, --verbose        受信したリクエストをすべて表示する
  -h, --help           このヘルプを表示する
`;

const {values: opts} = (() => {
	try {
		return parseArgs({
			options: {
				port: {type: "string", default: "4455"},
				scenes: {
					type: "string",
					default: "Setup,Game A,Game B,動画再生,Camera Only,Credit,Last(告知",
				},
				items: {
					type: "string",
					default: "Camera Only:INPUT - Game A,INPUT - Game B",
				},
				transition: {type: "string", default: "fade 500"},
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

const log = (...a: unknown[]) => console.log("[fake-obs]", ...a);
const debug = (...a: unknown[]) => {
	if (opts.verbose) log(...a);
};

type Transition =
	| {kind: "fade"; durationMs: number}
	| {kind: "cut"}
	| {kind: "stinger"; cutMs: number; totalMs: number};

const parseTransition = (spec: string): Transition | undefined => {
	const [kind, a, b] = spec.trim().split(/\s+/);
	const ms = (v: string | undefined) => {
		const n = Number(v);
		return v !== undefined && Number.isFinite(n) && n >= 0 ? n : undefined;
	};
	if (kind === "cut") return {kind};
	if (kind === "fade") {
		const durationMs = ms(a);
		return durationMs === undefined ? undefined : {kind, durationMs};
	}
	if (kind === "stinger") {
		const cutMs = ms(a);
		const totalMs = ms(b);
		return cutMs === undefined || totalMs === undefined || totalMs < cutMs
			? undefined
			: {kind, cutMs, totalMs};
	}
	return undefined;
};

// ---- OBS の状態 -------------------------------------------------

const scenes = (opts.scenes ?? "")
	.split(",")
	.map((s) => s.trim())
	.filter(Boolean);
if (scenes.length === 0) {
	console.error("--scenes: no scene names");
	process.exit(2);
}
// シーン名 → その中のソース (シーンアイテム)
type SceneItem = {id: number; sourceName: string; enabled: boolean};
const sceneItems = new Map<string, SceneItem[]>();
for (const part of (opts.items ?? "").split(";")) {
	const [sceneName, sources] = part.split(":");
	if (!sceneName?.trim() || !sources) continue;
	sceneItems.set(
		sceneName.trim(),
		sources
			.split(",")
			.map((name) => name.trim())
			.filter(Boolean)
			.map((sourceName, i) => ({id: i + 1, sourceName, enabled: i === 0})),
	);
}

const initialTransition = parseTransition(opts.transition ?? "");
if (!initialTransition) {
	console.error(`--transition: invalid value "${opts.transition}"`);
	process.exit(2);
}

let currentScene = scenes[0] ?? "";
let transition: Transition = initialTransition;
let recording = false;
let transitionTimers: NodeJS.Timeout[] = [];

// OBS を日本語で使ったときの、組み込みのトランジションの名前に合わせる
const TRANSITION_NAME = {
	fade: "フェード",
	cut: "カット",
	stinger: "Stinger",
} as const;
const TRANSITION_KIND = {
	fade: "fade_transition",
	cut: "cut_transition",
	stinger: "obs_stinger_transition",
} as const;

// シーンごとのトランジションの上書き。そのシーンへ切り替えるときだけ使われる
const overrides = new Map<
	string,
	{transitionName: string; durationMs: number | null}
>();

// そのシーンへ切り替えるときに使われるトランジション
const transitionTo = (sceneName: string): Transition => {
	const override = overrides.get(sceneName);
	if (!override) return transition;
	const kind = (Object.keys(TRANSITION_NAME) as Array<Transition["kind"]>).find(
		(k) => TRANSITION_NAME[k] === override.transitionName,
	);
	if (kind === "fade") {
		return {
			kind,
			durationMs:
				override.durationMs ??
				(transition.kind === "fade" ? transition.durationMs : 300),
		};
	}
	if (kind === "stinger") {
		return transition.kind === "stinger"
			? transition
			: {kind, cutMs: 3000, totalMs: 4000};
	}
	return {kind: "cut"};
};

const describeTransition = (t: Transition): string =>
	t.kind === "fade"
		? `Fade ${t.durationMs}ms`
		: t.kind === "stinger"
			? `Stinger (cut at ${t.cutMs}ms, ${t.totalMs}ms long)`
			: "Cut";

// ---- プロトコル -------------------------------------------------
// https://github.com/obsproject/obs-websocket/blob/master/docs/generated/protocol.md

const OP = {
	hello: 0,
	identify: 1,
	identified: 2,
	reidentify: 3,
	event: 5,
	request: 6,
	requestResponse: 7,
} as const;

// イベントの購読ビット (EventSubscription)
const INTENT = {scenes: 4, transitions: 16, outputs: 64} as const;

type Client = {
	ws: WebSocket;
	name: string;
	subscriptions: number;
	msgpack: boolean;
};
const clients = new Set<Client>();

const send = (c: Client, op: number, d: unknown) => {
	c.ws.send(c.msgpack ? encode({op, d}) : JSON.stringify({op, d}));
};

const emit = (eventType: string, eventIntent: number, eventData: unknown) => {
	for (const c of clients) {
		if ((c.subscriptions & eventIntent) === 0) continue;
		send(c, OP.event, {eventType, eventIntent, eventData});
	}
};

const setScene = (sceneName: string) => {
	for (const t of transitionTimers) clearTimeout(t);
	const from = currentScene;
	currentScene = sceneName;
	const used = transitionTo(sceneName);
	const data = {
		transitionName: TRANSITION_NAME[used.kind],
		transitionUuid: "fake-transition",
	};
	log(
		`scene: "${from}" -> "${sceneName}" (${describeTransition(used)}${
			overrides.has(sceneName) ? ", scene override" : ""
		})`,
	);
	emit("SceneTransitionStarted", INTENT.transitions, data);
	emit("CurrentProgramSceneChanged", INTENT.scenes, {
		sceneName,
		sceneUuid: `fake-${sceneName}`,
	});
	// スティンガーでは SceneTransitionEnded が切替点、SceneTransitionVideoEnded が
	// 映像の終わりに出る。ほかは両方とも終わりに出る
	const endedMs =
		used.kind === "fade"
			? used.durationMs
			: used.kind === "stinger"
				? used.cutMs
				: 0;
	const videoEndedMs = used.kind === "stinger" ? used.totalMs : endedMs;
	transitionTimers = [
		setTimeout(() => {
			emit("SceneTransitionEnded", INTENT.transitions, data);
			debug("transition ended");
		}, endedMs),
		setTimeout(() => {
			emit("SceneTransitionVideoEnded", INTENT.transitions, data);
			debug("transition video ended");
		}, videoEndedMs),
	];
};

const setRecording = (active: boolean) => {
	recording = active;
	emit("RecordStateChanged", INTENT.outputs, {
		outputActive: active,
		outputState: active
			? "OBS_WEBSOCKET_OUTPUT_STARTED"
			: "OBS_WEBSOCKET_OUTPUT_STOPPED",
		outputPath: null,
	});
};

type RequestResult =
	| {ok: true; data?: Record<string, unknown>}
	| {ok: false; code: number; comment: string};

const handleRequest = (
	requestType: string,
	requestData: Record<string, unknown> | undefined,
): RequestResult => {
	switch (requestType) {
		case "GetVersion":
			return {
				ok: true,
				data: {
					obsVersion: "31.0.0-fake",
					obsWebSocketVersion: "5.5.0",
					rpcVersion: 1,
				},
			};
		case "GetSceneList":
			return {
				ok: true,
				data: {
					currentProgramSceneName: currentScene,
					scenes: scenes.map((sceneName, sceneIndex) => ({
						sceneName,
						sceneIndex,
					})),
				},
			};
		case "GetCurrentProgramScene":
			return {
				ok: true,
				data: {
					sceneName: currentScene,
					sceneUuid: `fake-${currentScene}`,
					currentProgramSceneName: currentScene,
				},
			};
		case "SetCurrentProgramScene": {
			const sceneName = requestData?.["sceneName"];
			if (typeof sceneName !== "string" || !scenes.includes(sceneName)) {
				return {
					ok: false,
					code: 600, // ResourceNotFound
					comment: `No source was found by the name of \`${String(sceneName)}\`.`,
				};
			}
			setScene(sceneName);
			return {ok: true};
		}
		case "GetSceneItemId": {
			const item = sceneItems
				.get(String(requestData?.["sceneName"]))
				?.find((it) => it.sourceName === requestData?.["sourceName"]);
			if (!item) {
				return {
					ok: false,
					code: 600, // ResourceNotFound
					comment: `No scene items were found in scene \`${String(requestData?.["sceneName"])}\` with the name \`${String(requestData?.["sourceName"])}\`.`,
				};
			}
			return {ok: true, data: {sceneItemId: item.id}};
		}
		case "SetSceneItemEnabled": {
			const sceneName = String(requestData?.["sceneName"]);
			const item = sceneItems
				.get(sceneName)
				?.find((it) => it.id === requestData?.["sceneItemId"]);
			if (!item) {
				return {
					ok: false,
					code: 600, // ResourceNotFound
					comment: `No scene items were found in scene \`${sceneName}\` with the ID \`${String(requestData?.["sceneItemId"])}\`.`,
				};
			}
			item.enabled = requestData?.["sceneItemEnabled"] === true;
			log(
				`item: "${sceneName}" / "${item.sourceName}" ${item.enabled ? "shown" : "hidden"}`,
			);
			return {ok: true};
		}
		case "GetSceneTransitionList":
			return {
				ok: true,
				data: {
					currentSceneTransitionName: TRANSITION_NAME[transition.kind],
					currentSceneTransitionUuid: "fake-transition",
					currentSceneTransitionKind: TRANSITION_KIND[transition.kind],
					transitions: (
						Object.keys(TRANSITION_NAME) as Array<Transition["kind"]>
					).map((kind) => ({
						transitionName: TRANSITION_NAME[kind],
						transitionUuid: `fake-${kind}`,
						transitionKind: TRANSITION_KIND[kind],
						transitionFixed: kind !== "fade",
						transitionConfigurable: kind === "stinger",
					})),
				},
			};
		case "GetSceneSceneTransitionOverride": {
			const override = overrides.get(String(requestData?.["sceneName"]));
			return {
				ok: true,
				data: {
					transitionName: override?.transitionName ?? null,
					transitionDuration: override?.durationMs ?? null,
				},
			};
		}
		case "SetSceneSceneTransitionOverride": {
			const sceneName = String(requestData?.["sceneName"]);
			const name = requestData?.["transitionName"];
			const duration = requestData?.["transitionDuration"];
			if (!scenes.includes(sceneName)) {
				return {
					ok: false,
					code: 600, // ResourceNotFound
					comment: `No source was found by the name of \`${sceneName}\`.`,
				};
			}
			if (
				typeof name === "string" &&
				!Object.values<string>(TRANSITION_NAME).includes(name)
			) {
				return {
					ok: false,
					code: 600, // ResourceNotFound
					comment: `No scene transition was found by the name of \`${name}\`.`,
				};
			}
			if (typeof name !== "string") {
				overrides.delete(sceneName);
				log(`override: "${sceneName}" cleared`);
				return {ok: true};
			}
			overrides.set(sceneName, {
				transitionName: name,
				durationMs: typeof duration === "number" ? duration : null,
			});
			log(
				`override: "${sceneName}" uses "${name}"${
					typeof duration === "number" ? ` ${duration}ms` : ""
				}`,
			);
			return {ok: true};
		}
		case "GetCurrentSceneTransition":
			return {
				ok: true,
				data: {
					transitionName: TRANSITION_NAME[transition.kind],
					transitionUuid: "fake-transition",
					transitionKind: TRANSITION_KIND[transition.kind],
					transitionFixed: transition.kind !== "fade",
					transitionDuration:
						transition.kind === "fade" ? transition.durationMs : null,
					transitionConfigurable: transition.kind === "stinger",
					transitionSettings:
						transition.kind === "stinger"
							? {path: "fake.webm", transition_point: transition.cutMs}
							: null,
				},
			};
		case "GetRecordStatus":
			return {ok: true, data: {outputActive: recording, outputPaused: false}};
		case "StartRecord":
			setRecording(true);
			return {ok: true};
		case "StopRecord":
			setRecording(false);
			return {ok: true, data: {outputPath: ""}};
		default:
			return {
				ok: false,
				code: 204, // UnknownRequestType
				comment: `fake-obs does not implement ${requestType}`,
			};
	}
};

const port = Number(opts.port);
const wss = new WebSocketServer({
	port,
	handleProtocols: (protocols) =>
		protocols.has("obswebsocket.msgpack")
			? "obswebsocket.msgpack"
			: protocols.has("obswebsocket.json")
				? "obswebsocket.json"
				: false,
});

wss.on("connection", (ws, req) => {
	const c: Client = {
		ws,
		name: `${req.socket.remoteAddress ?? "?"}:${req.socket.remotePort ?? "?"}`,
		subscriptions: 0,
		msgpack: ws.protocol === "obswebsocket.msgpack",
	};
	debug(`connected: ${c.name} (${ws.protocol})`);
	send(c, OP.hello, {obsWebSocketVersion: "5.5.0", rpcVersion: 1});

	ws.on("message", (raw, isBinary) => {
		let msg: {op?: number; d?: Record<string, unknown>};
		try {
			msg = (
				isBinary ? decode(raw as Buffer) : JSON.parse(String(raw))
			) as typeof msg;
		} catch {
			return;
		}
		const d = msg.d ?? {};
		if (msg.op === OP.identify || msg.op === OP.reidentify) {
			const subs = d["eventSubscriptions"];
			// 指定がなければ、頻度の高いもの以外すべて (obs-websocket の既定)
			c.subscriptions = typeof subs === "number" ? subs : 0x7ff;
			clients.add(c);
			send(c, OP.identified, {negotiatedRpcVersion: 1});
			if (msg.op === OP.identify) log(`identified: ${c.name}`);
			return;
		}
		if (msg.op === OP.request) {
			const requestType = String(d["requestType"]);
			const requestId = d["requestId"];
			const requestData = d["requestData"] as
				Record<string, unknown> | undefined;
			debug(`<- ${requestType} ${JSON.stringify(requestData ?? {})}`);
			const result = handleRequest(requestType, requestData);
			if (!result.ok) log(`${requestType}: ${result.comment}`);
			send(c, OP.requestResponse, {
				requestType,
				requestId,
				requestStatus: result.ok
					? {result: true, code: 100}
					: {result: false, code: result.code, comment: result.comment},
				...(result.ok && result.data ? {responseData: result.data} : {}),
			});
		}
	});
	ws.on("close", () => {
		if (clients.delete(c)) log(`disconnected: ${c.name}`);
	});
	ws.on("error", (err) => log(`${c.name}: ${err.message}`));
});

wss.on("error", (err) => {
	console.error(`[fake-obs] server error: ${err.message}`);
	process.exit(1);
});

// ---- コマンド ---------------------------------------------------

const COMMAND_HELP = `Commands:
  scene <name>          OBS 側でシーンを切り替える (シーン名は空白を含んでよい)
  transition <spec>     トランジションを変える (fade <ms> / cut / stinger <切替点ms> <長さms>)
  status                シーン・トランジション・接続中のクライアントを表示
  help                  このヘルプ
  quit                  終了`;

const runCommand = (line: string): string => {
	const [cmd, ...rest] = line.trim().split(/\s+/);
	const arg = rest.join(" ");
	switch ((cmd ?? "").toLowerCase()) {
		case "":
			return "";
		case "scene":
			if (!scenes.includes(arg)) {
				return `unknown scene "${arg}" (scenes: ${scenes.join(", ")})`;
			}
			setScene(arg);
			return "";
		case "transition": {
			const t = parseTransition(arg);
			if (!t) {
				return "usage: transition fade <ms> | cut | stinger <cutMs> <totalMs>";
			}
			transition = t;
			return "";
		}
		case "status":
			return [
				`scene: "${currentScene}" (scenes: ${scenes.join(", ")})`,
				`transition: ${describeTransition(transition)}`,
				...[...overrides].map(
					([sceneName, o]) =>
						`override for "${sceneName}": ${o.transitionName}${
							o.durationMs === null ? "" : ` ${o.durationMs}ms`
						}`,
				),
				...[...sceneItems].map(
					([sceneName, items]) =>
						`items in "${sceneName}": ${items
							.map(
								(it) => `${it.sourceName}=${it.enabled ? "shown" : "hidden"}`,
							)
							.join(", ")}`,
				),
				`recording: ${recording ? "on" : "off"}`,
				`clients: ${[...clients].map((c) => c.name).join(", ") || "none"}`,
			].join("\n");
		case "help":
		case "?":
			return COMMAND_HELP;
		case "quit":
		case "exit":
			shutdown();
			return "";
		default:
			return `unknown command "${cmd}" (type help)`;
	}
};

function shutdown(): void {
	log("shutting down");
	for (const c of clients) c.ws.close();
	wss.close(() => process.exit(0));
	// 閉じない接続が残っていても終わる
	setTimeout(() => process.exit(0), 500).unref();
}

for (const sig of ["SIGINT", "SIGTERM"] as const) {
	process.on(sig, shutdown);
}

wss.on("listening", () => {
	log(`obs-websocket on ws://0.0.0.0:${port} (no authentication)`);
	log(`scenes: ${scenes.join(", ")} / current: "${currentScene}"`);
	const rl = readline.createInterface({
		input: process.stdin,
		output: process.stdout,
		terminal: process.stdin.isTTY,
	});
	rl.on("line", (line) => {
		const message = runCommand(line);
		if (message) console.log(message);
	});
	// TTY で Ctrl-D なら終了。標準入力が閉じただけなら動き続ける
	rl.on("close", () => {
		if (process.stdin.isTTY) shutdown();
	});
	log('ready. type "help" for commands');
});
