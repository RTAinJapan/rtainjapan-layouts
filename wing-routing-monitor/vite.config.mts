import {defineConfig} from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
	root: "src/web",
	base: "./",
	plugins: [react()],
	build: {
		outDir: "../../dist/web",
		emptyOutDir: true,
	},
	server: {
		port: 5180,
		proxy: {
			// 開発時は `npm run dev:server` (既定 17880) に WebSocket を中継する
			"/ws": {target: "ws://127.0.0.1:17880", ws: true},
		},
	},
});
