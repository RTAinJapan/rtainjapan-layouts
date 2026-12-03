import path from "node:path";
import {startServer} from "./server";

/**
 * Electron を使わずに起動するエントリ (開発時 / ブラウザで見る運用向け)。
 *
 *   node dist/node/server/cli.js [--config <path>] [--port <n>] [--host <addr>]
 */
const args = process.argv.slice(2);
const opt = (name: string): string | undefined => {
	const i = args.indexOf(`--${name}`);
	return i >= 0 ? args[i + 1] : undefined;
};

const portArg = opt("port");

startServer({
	configPath: path.resolve(opt("config") ?? "wing-routing-monitor.config.json"),
	staticDir: path.resolve(__dirname, "../../web"),
	port: portArg ? Number(portArg) : undefined,
	host: opt("host"),
}).catch((err: unknown) => {
	console.error(err);
	process.exit(1);
});
