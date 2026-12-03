import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import {WebSocketServer, WebSocket} from "ws";
import {normalizeConfig} from "../shared/config";
import type {
	AppConfig,
	ClientMessage,
	ServerMessage,
	StripState,
} from "../shared/types";
import {WingClient} from "../wing/client";
import {discoverWing} from "../wing/discovery";
import {ConfigStore} from "./config-store";

/**
 * WING クライアントを動かし、画面 (静的ファイル) と WebSocket で状態を配信する。
 * Electron からも、単体 (node dist/node/server/cli.js) からも同じものを使う。
 */

export type ServerOptions = {
	configPath: string;
	/** ビルド済み画面 (dist/web)。無ければ静的配信しない (vite dev server を使う開発時) */
	staticDir?: string;
	/** 指定時は設定ファイルの server.port / lanAccess より優先 */
	port?: number;
	host?: string;
	log?: (msg: string) => void;
};

export type RunningServer = {
	url: string;
	port: number;
	close: () => Promise<void>;
};

const VERSION = "0.1.0";

const MIME: Record<string, string> = {
	".html": "text/html; charset=utf-8",
	".js": "text/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".svg": "image/svg+xml",
	".png": "image/png",
	".ico": "image/x-icon",
	".json": "application/json",
	".woff2": "font/woff2",
};

export const startServer = async (
	opts: ServerOptions,
): Promise<RunningServer> => {
	const log = opts.log ?? ((m: string) => console.log(`[wing-monitor] ${m}`));
	const store = new ConfigStore(opts.configPath);
	let config: AppConfig = store.load();
	log(`設定ファイル: ${store.filePath}`);

	// ---- WING ----
	const client = new WingClient(config);
	const strips = new Map<string, StripState>();
	const wireClient = (c: WingClient) => {
		c.on("strips", (changed: StripState[]) => {
			for (const s of changed) strips.set(`${s.kind}:${s.index}`, s);
			broadcast({type: "strips", strips: changed});
		});
		c.on("meters", (frame) => broadcast({type: "meters", frame}));
		c.on("status", (status) => broadcast({type: "status", status}));
		c.on("log", (m: string) => log(m));
	};
	wireClient(client);

	// ---- HTTP (静的ファイル) ----
	const staticDir =
		opts.staticDir && fs.existsSync(opts.staticDir)
			? path.resolve(opts.staticDir)
			: null;
	const server = http.createServer((req, res) => {
		if (!staticDir) {
			res.writeHead(404).end("static files not built");
			return;
		}
		const urlPath = decodeURIComponent((req.url ?? "/").split("?")[0] ?? "/");
		let file = path.normalize(path.join(staticDir, urlPath));
		if (file !== staticDir && !file.startsWith(staticDir + path.sep)) {
			res.writeHead(403).end();
			return;
		}
		if (urlPath.endsWith("/")) file = path.join(file, "index.html");
		fs.readFile(file, (err, data) => {
			if (err) {
				res.writeHead(404).end();
				return;
			}
			res.writeHead(200, {
				"Content-Type":
					MIME[path.extname(file).toLowerCase()] ?? "application/octet-stream",
				"Cache-Control": "no-cache",
			});
			res.end(data);
		});
	});

	// ---- WebSocket ----
	const wss = new WebSocketServer({server, path: "/ws"});
	const send = (ws: WebSocket, msg: ServerMessage) => {
		if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
	};
	function broadcast(msg: ServerMessage) {
		const data = JSON.stringify(msg);
		for (const ws of wss.clients) {
			// 描画が追いつかないクライアントにはメーターを溜め込まない
			if (msg.type === "meters" && ws.bufferedAmount > 256 * 1024) continue;
			if (ws.readyState === WebSocket.OPEN) ws.send(data);
		}
	}

	wss.on("connection", (ws) => {
		send(ws, {
			type: "hello",
			config,
			strips: [...strips.values()],
			status: client.getStatus(),
			version: VERSION,
		});
		ws.on("message", (raw) => {
			let msg: ClientMessage;
			try {
				msg = JSON.parse(raw.toString()) as ClientMessage;
			} catch {
				return;
			}
			if (msg.type === "setConfig") {
				try {
					const next = normalizeConfig(msg.config);
					store.save(next);
					const prevWing = JSON.stringify(config.wing);
					config = next;
					if (prevWing !== JSON.stringify(next.wing)) strips.clear();
					client.updateConfig(next);
					broadcast({type: "config", config: next});
					log("設定を保存しました");
				} catch (err) {
					send(ws, {type: "configError", message: (err as Error).message});
				}
			} else if (msg.type === "discover") {
				discoverWing()
					.then((consoles) => send(ws, {type: "discovery", consoles}))
					.catch((err: Error) =>
						send(ws, {type: "discovery", consoles: [], error: err.message}),
					);
			}
		});
	});

	// ---- listen ----
	const host = opts.host ?? (config.server.lanAccess ? "0.0.0.0" : "127.0.0.1");
	const wantPort = opts.port ?? config.server.port;
	const port = await new Promise<number>((resolve, reject) => {
		const tryListen = (p: number, fallback: boolean) => {
			server.once("error", (err: NodeJS.ErrnoException) => {
				if (fallback && err.code === "EADDRINUSE") {
					log(`ポート ${p} は使用中のため空きポートを使います`);
					tryListen(0, false);
				} else {
					reject(err);
				}
			});
			server.listen(p, host, () => {
				const addr = server.address();
				resolve(typeof addr === "object" && addr ? addr.port : p);
			});
		};
		tryListen(wantPort, wantPort !== 0);
	});

	client.start();
	const url = `http://127.0.0.1:${port}/`;
	log(`画面: ${url}${host === "0.0.0.0" ? " (LAN 公開中)" : ""}`);

	return {
		url,
		port,
		close: async () => {
			client.stop();
			for (const ws of wss.clients) ws.terminate();
			await new Promise<void>((r) => wss.close(() => r()));
			await new Promise<void>((r) => server.close(() => r()));
		},
	};
};
