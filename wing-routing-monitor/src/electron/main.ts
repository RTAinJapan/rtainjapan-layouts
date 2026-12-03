import path from "node:path";
import {app, BrowserWindow, Menu, shell, dialog} from "electron";
import {startServer, type RunningServer} from "../server/server";

/**
 * Electron のエントリ。中身は src/server/server.ts をそのまま起動して、
 * その画面をウィンドウで開くだけ (WING との通信はすべて Node 側で行う)。
 */

// メーター受信 UDP ポートを取り合わないよう多重起動を禁止
if (!app.requestSingleInstanceLock()) {
	app.quit();
}

let server: RunningServer | null = null;
let win: BrowserWindow | null = null;

const createWindow = (url: string) => {
	win = new BrowserWindow({
		width: 1600,
		height: 900,
		backgroundColor: "#0f1115",
		title: "WING Routing Monitor",
		autoHideMenuBar: true,
		webPreferences: {
			contextIsolation: true,
			nodeIntegration: false,
			sandbox: true,
		},
	});
	// 外部リンクは既定ブラウザで開く
	win.webContents.setWindowOpenHandler(({url: target}) => {
		void shell.openExternal(target);
		return {action: "deny"};
	});
	void win.loadURL(url);
	win.on("closed", () => {
		win = null;
	});
};

app.on("second-instance", () => {
	if (win) {
		if (win.isMinimized()) win.restore();
		win.focus();
	}
});

app.whenReady().then(async () => {
	Menu.setApplicationMenu(
		Menu.buildFromTemplate([
			{
				label: "表示",
				submenu: [
					{role: "reload", label: "再読み込み"},
					{role: "togglefullscreen", label: "全画面"},
					{role: "zoomIn", label: "拡大"},
					{role: "zoomOut", label: "縮小"},
					{role: "resetZoom", label: "等倍"},
					{type: "separator"},
					{role: "toggleDevTools", label: "開発者ツール"},
				],
			},
			{
				label: "設定ファイル",
				submenu: [
					{
						label: "保存場所を開く",
						click: () => void shell.openPath(app.getPath("userData")),
					},
				],
			},
		]),
	);

	try {
		server = await startServer({
			configPath: path.join(app.getPath("userData"), "config.json"),
			staticDir: path.join(__dirname, "../../web"),
		});
		createWindow(server.url);
	} catch (err) {
		dialog.showErrorBox(
			"WING Routing Monitor",
			`起動できませんでした: ${(err as Error).message}`,
		);
		app.quit();
	}
});

app.on("window-all-closed", () => {
	app.quit();
});

app.on("before-quit", () => {
	void server?.close();
});
