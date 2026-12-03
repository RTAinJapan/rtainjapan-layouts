/**
 * サーバ (Node / Electron main) と画面 (web) で共有する型。
 * ここに置くものは Node API にも DOM にも依存させないこと。
 */

/** WING のストリップ種別 (OSC のトップレベル名と同じ) */
export type StripKind = "ch" | "aux" | "bus" | "main" | "mtx";

/** 横軸 (入力) に置ける種別。bus は「バス→バス / バス→メイン」の経路確認用 */
export type SourceKind = "ch" | "aux" | "bus" | "main";

/** 縦軸 (出力先) に置ける種別 */
export type DestKind = "bus" | "main" | "mtx";

export const STRIP_COUNT: Record<StripKind, number> = {
	ch: 40,
	aux: 8,
	bus: 16,
	main: 4,
	mtx: 8,
};

export const STRIP_LABEL: Record<StripKind, string> = {
	ch: "CH",
	aux: "AUX",
	bus: "BUS",
	main: "MAIN",
	mtx: "MTX",
};

export const stripKey = (kind: StripKind, index: number) => `${kind}:${index}`;

/** 横軸 1 列 = 入力 1 本 */
export type ColumnDef = {
	id: string;
	kind: SourceKind;
	index: number;
	/** 表示名。空なら WING 上の名前を使う */
	label: string;
	/** 見出しのグルーピング (例: "A卓")。連続する同名グループを 1 つの見出しにまとめる */
	group: string;
};

/** 縦軸 1 行 = 出力先 1 本 */
export type RowDef = {
	id: string;
	kind: DestKind;
	index: number;
	label: string;
	group: string;
};

export type WingConnectionConfig = {
	/** WING の IP アドレス。空なら接続しない */
	address: string;
	/** OSC (UDP) ポート。WING 固定値 2223 */
	oscPort: number;
	/** ネイティブ (TCP) ポート。WING 固定値 2222。メーター要求に使う */
	tcpPort: number;
	/**
	 * メーターを受け取るローカル UDP ポート。
	 * nodecg 側 (既定 14135) と同じ PC で動かす場合に衝突しないよう別の値にする。
	 */
	meterPort: number;
	/** ノードダンプ (センド設定・名前など) を取り直す周期 */
	pollIntervalMs: number;
	/** 実効ミュート / 実効フェーダー ($mute / $fdr) を取り直す周期 */
	fastPollIntervalMs: number;
	/**
	 * OSC イベント購読 (/*S~) を使って変更を即時反映するか。
	 * WING の購読は「最後に要求した 1 クライアントのみ」有効なので、
	 * 同じ WING に他のアプリ (X-Live 系ツール等) が購読していると奪い合いになる。
	 * 既定は OFF (ポーリングのみ)。
	 */
	useEventSubscription: boolean;
};

export type ServerConfig = {
	/** 画面配信用 HTTP ポート */
	port: number;
	/** true なら 0.0.0.0 で待ち受け、同一 LAN の別 PC / タブレットのブラウザからも閲覧できる */
	lanAccess: boolean;
};

export type DisplayConfig = {
	/** 推定流入レベルがこの dBFS 以上ならセルを「鳴っている」扱いで光らせる */
	signalThresholdDb: number;
	/** セルの幅 (px) */
	cellWidth: number;
};

export type AppConfig = {
	wing: WingConnectionConfig;
	server: ServerConfig;
	display: DisplayConfig;
	rows: RowDef[];
	columns: ColumnDef[];
};

/**
 * WING から読んだストリップ 1 本の状態。
 * params は OSC パス (ストリップ以下の相対パス) → 値文字列のフラットな map。
 * 画面に送るのはセンド判定に必要なキー (send/..., main/...) のみに絞っている。
 */
export type StripState = {
	kind: StripKind;
	index: number;
	/** WING 上の名前 (ch/aux はソース連動名 $name を優先) */
	name: string;
	/** WING の色番号 1..12 (不明なら null) */
	color: number | null;
	/** ストリップ自身のミュートスイッチ */
	mute: boolean | null;
	/** 実効ミュート ($mute)。ミュートグループ / DCA を含む。0 = 鳴る */
	effMute: number | null;
	/** フェーダー (dB, -144 = -∞) */
	fader: number | null;
	/** DCA 込みの実効フェーダー ($fdr) */
	effFader: number | null;
	params: Record<string, string>;
	/** 最後に WING から値を受け取った時刻 (epoch ms) */
	updatedAt: number;
};

/** [inL, inR, outL, outR] (dBFS) */
export type MeterValues = [number, number, number, number];

/** stripKey → メーター値 */
export type MeterFrame = Record<string, MeterValues>;

export type LinkState = "disabled" | "waiting" | "ok";

export type WingStatus = {
	address: string;
	/** OSC の応答状況 */
	osc: LinkState;
	oscLastRxAt: number | null;
	/** メーター (TCP 2222 で要求 → UDP で受信) の受信状況 */
	meter: LinkState;
	meterLastRxAt: number | null;
	/** `/?` の応答 (例: "WING,192.168.1.71,PGM,ngc-full,...") */
	consoleInfo: string;
	/** OSC イベント購読を使用中か */
	eventSubscription: boolean;
	lastError: string;
};

export type DiscoveredConsole = {
	ip: string;
	name: string;
	model: string;
	serial: string;
	firmware: string;
};

// ---- WebSocket メッセージ ----

export type ServerMessage =
	| {
			type: "hello";
			config: AppConfig;
			strips: StripState[];
			status: WingStatus;
			version: string;
	  }
	| {type: "config"; config: AppConfig}
	| {type: "strips"; strips: StripState[]}
	| {type: "meters"; frame: MeterFrame}
	| {type: "status"; status: WingStatus}
	| {type: "discovery"; consoles: DiscoveredConsole[]; error?: string}
	| {type: "configError"; message: string};

export type ClientMessage =
	| {type: "setConfig"; config: AppConfig}
	| {type: "discover"};
