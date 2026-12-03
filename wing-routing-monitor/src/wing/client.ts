import dgram from "node:dgram";
import net from "node:net";
import {EventEmitter} from "node:events";
import {parseDb} from "../shared/routing";
import {
	stripKey,
	type AppConfig,
	type MeterFrame,
	type StripKind,
	type StripState,
	type WingConnectionConfig,
	type WingStatus,
} from "../shared/types";
import {decodeOsc, encodeOsc, oscValueString, type OscMessage} from "./osc";
import {parseNodeDump} from "./node-dump";
import {
	buildDeclarePort,
	buildMeterRenew,
	buildMeterRequest,
	parseMeterPacket,
	sortTargets,
	type MeterTarget,
} from "./native";

/**
 * WING から「センド設定・フェーダー・ミュート・メーター」を読み取るクライアント。
 * 書き込みは一切しない (読み取り専用)。
 *
 * 取得経路:
 *   1. OSC (UDP 2223) ポーリング
 *      - 低速: `/<kind>/<n> ,s *` ノードダンプ … センド (send/*, main/*)、mute、fdr、name、col を 1 パケットで取得
 *               ch / aux はソース連動名 `$name` も読む
 *      - 高速: `$mute` / `$fdr` (ミュートグループ・DCA 込みの実効値。ダンプには含まれない)
 *      - 任意: `/*S~` イベント購読 (既定 OFF。WING の購読は 1 クライアント限定で他アプリと奪い合うため)
 *   2. メーター: TCP 2222 で要求 → 指定 UDP ポートに約 20Hz で届く
 *
 * events:
 *   "strips" (StripState[])  変化したストリップ
 *   "meters" (MeterFrame)    メーター (最大 ~30Hz に間引き)
 *   "status" (WingStatus)
 *   "log"    (string)
 */

const METER_REPORT_ID = 0x57524d31; // "WRM1" (nodecg 側の report id 2 とは別)
const KEEP_PARAM = /^(send|main)\//;

type StripRecord = {
	kind: StripKind;
	index: number;
	params: Record<string, string>;
	name: string;
	srcName: string | null;
	color: number | null;
	srcColor: number | null;
	mute: boolean | null;
	effMute: number | null;
	fader: number | null;
	effFader: number | null;
	updatedAt: number;
	lastSerialized: string;
};

const STRIP_ADDR = /^\/(ch|aux|bus|main|mtx)\/(\d+)(?:\/(.+))?$/;

export class WingClient extends EventEmitter {
	private config: WingConnectionConfig;
	private targets: MeterTarget[] = [];
	private watched = new Set<string>();
	private strips = new Map<string, StripRecord>();

	private osc: dgram.Socket | null = null;
	private meterSock: dgram.Socket | null = null;
	private tcp: net.Socket | null = null;
	private timers: NodeJS.Timeout[] = [];
	private reconnectTimer: NodeJS.Timeout | null = null;
	private reconnectDelay = 1000;
	private generation = 0;

	private sendQueue: Array<{key: string; buf: Buffer}> = [];
	private queuedAddrs = new Set<string>();
	private pumpTimer: NodeJS.Timeout | null = null;

	private pendingMeters: MeterFrame = {};
	private meterFlushTimer: NodeJS.Timeout | null = null;
	private dirty = new Set<string>();
	private dirtyTimer: NodeJS.Timeout | null = null;

	private status: WingStatus = {
		address: "",
		osc: "disabled",
		oscLastRxAt: null,
		meter: "disabled",
		meterLastRxAt: null,
		consoleInfo: "",
		eventSubscription: false,
		lastError: "",
	};
	private lastStatusJson = "";
	private slowCycle = 0;

	constructor(config: AppConfig) {
		super();
		this.config = config.wing;
		this.setTargets(WingClient.collectTargets(config));
	}

	private setTargets(targets: MeterTarget[]) {
		this.targets = targets;
		this.watched = new Set(targets.map((t) => stripKey(t.kind, t.index)));
	}

	/** 行・列から監視対象ストリップを重複なく列挙 */
	static collectTargets(config: AppConfig): MeterTarget[] {
		const seen = new Set<string>();
		const out: MeterTarget[] = [];
		for (const s of [...config.rows, ...config.columns]) {
			const k = stripKey(s.kind, s.index);
			if (seen.has(k)) continue;
			seen.add(k);
			out.push({kind: s.kind, index: s.index});
		}
		return sortTargets(out);
	}

	getStatus(): WingStatus {
		return {...this.status};
	}

	getStrips(): StripState[] {
		return [...this.strips.values()].map((r) => this.toState(r));
	}

	start() {
		this.connect();
	}

	stop() {
		this.generation++;
		this.teardown();
		this.removeAllListeners();
	}

	/** 設定変更を反映。接続先が変わったら張り直し、監視対象だけ変わったら再要求のみ */
	updateConfig(config: AppConfig) {
		const prev = this.config;
		const prevTargets = JSON.stringify(this.targets);
		this.config = config.wing;
		this.setTargets(WingClient.collectTargets(config));

		const connKeys: Array<keyof WingConnectionConfig> = [
			"address",
			"oscPort",
			"tcpPort",
			"meterPort",
			"pollIntervalMs",
			"fastPollIntervalMs",
			"useEventSubscription",
		];
		if (connKeys.some((k) => prev[k] !== this.config[k])) {
			this.connect();
			return;
		}
		if (prevTargets !== JSON.stringify(this.targets)) {
			this.sendMeterRequest();
			this.pollSlow();
		}
	}

	// ------------------------------------------------------------------
	// 接続管理
	// ------------------------------------------------------------------

	private teardown() {
		for (const t of this.timers) clearInterval(t);
		this.timers = [];
		for (const t of [
			this.reconnectTimer,
			this.pumpTimer,
			this.meterFlushTimer,
			this.dirtyTimer,
		]) {
			if (t) clearTimeout(t);
		}
		this.reconnectTimer = this.pumpTimer = null;
		this.meterFlushTimer = this.dirtyTimer = null;
		this.sendQueue = [];
		this.queuedAddrs.clear();
		if (this.tcp) {
			this.tcp.removeAllListeners();
			this.tcp.on("error", () => undefined);
			this.tcp.destroy();
			this.tcp = null;
		}
		for (const s of [this.osc, this.meterSock]) {
			if (!s) continue;
			s.removeAllListeners();
			s.on("error", () => undefined);
			try {
				s.close();
			} catch {
				/* already closed */
			}
		}
		this.osc = this.meterSock = null;
	}

	private connect() {
		this.teardown();
		const gen = ++this.generation;
		const alive = () => gen === this.generation;
		const cfg = this.config;

		this.strips.clear();
		this.patchStatus({
			address: cfg.address,
			osc: cfg.address ? "waiting" : "disabled",
			meter: cfg.address ? "waiting" : "disabled",
			oscLastRxAt: null,
			meterLastRxAt: null,
			consoleInfo: "",
			eventSubscription: false,
			lastError: "",
		});
		if (!cfg.address) {
			this.log("WING のアドレスが未設定です");
			return;
		}

		// ---- OSC ----
		const osc = dgram.createSocket("udp4");
		this.osc = osc;
		osc.on("message", (msg) => {
			if (!alive()) return;
			const m = decodeOsc(msg);
			if (m) this.handleOsc(m);
		});
		osc.on("error", (err) => {
			if (!alive()) return;
			this.log(`OSC UDP エラー: ${err.message}`);
			this.patchStatus({lastError: `OSC: ${err.message}`});
		});
		osc.bind(0, () => {
			if (!alive()) return;
			this.pollSlow();
			this.pollFast();
			if (cfg.useEventSubscription) this.subscribeEvents();
		});

		this.timers.push(
			setInterval(() => alive() && this.pollSlow(), cfg.pollIntervalMs),
			setInterval(() => alive() && this.pollFast(), cfg.fastPollIntervalMs),
			setInterval(() => alive() && this.checkHealth(), 1000),
		);
		if (cfg.useEventSubscription) {
			// 購読は 10 秒で切れるので 8 秒ごとに更新
			this.timers.push(
				setInterval(() => alive() && this.subscribeEvents(), 8000),
			);
		}

		// ---- メーター受信 UDP ----
		const ms = dgram.createSocket({type: "udp4", reuseAddr: false});
		this.meterSock = ms;
		ms.on("message", (msg) => {
			if (alive()) this.handleMeterPacket(msg);
		});
		ms.on("error", (err) => {
			if (!alive()) return;
			const msg = `メーター受信ポート ${cfg.meterPort} を開けません: ${err.message}`;
			this.log(msg);
			this.patchStatus({lastError: msg});
		});
		ms.bind(cfg.meterPort);

		this.connectTcp(gen);
		// メーター要求は 5 秒で失効するので 3 秒ごとに延長
		this.timers.push(
			setInterval(() => {
				const tcp = this.tcp;
				if (!alive() || !tcp || tcp.destroyed || tcp.connecting) return;
				tcp.write(buildMeterRenew(METER_REPORT_ID));
			}, 3000),
		);
	}

	private connectTcp(gen: number) {
		const alive = () => gen === this.generation;
		const cfg = this.config;
		const sock = net.createConnection({host: cfg.address, port: cfg.tcpPort});
		this.tcp = sock;
		sock.setNoDelay(true);
		sock.on("connect", () => {
			if (!alive()) return;
			this.reconnectDelay = 1000;
			this.log(`TCP ${cfg.address}:${cfg.tcpPort} 接続`);
			this.sendMeterRequest();
		});
		// 受信データは使わないが読み捨てないとバッファが溜まる
		sock.on("data", () => undefined);
		sock.on("error", (err) => {
			if (!alive()) return;
			this.patchStatus({lastError: `TCP: ${err.message}`});
		});
		sock.on("close", () => {
			if (!alive()) return;
			this.tcp = null;
			const delay = this.reconnectDelay;
			this.reconnectDelay = Math.min(delay * 2, 10000);
			this.log(`TCP 切断。${delay}ms 後に再接続`);
			this.reconnectTimer = setTimeout(() => {
				if (alive()) this.connectTcp(gen);
			}, delay);
		});
	}

	private sendMeterRequest() {
		const tcp = this.tcp;
		if (!tcp || tcp.destroyed || tcp.connecting) return;
		tcp.write(buildDeclarePort(this.config.meterPort));
		tcp.write(buildMeterRequest(METER_REPORT_ID, this.targets));
	}

	// ------------------------------------------------------------------
	// OSC 送信 (簡易レート制御)
	// ------------------------------------------------------------------

	private enqueue(address: string, dumpRequest = false) {
		const key = dumpRequest ? `${address} *` : address;
		if (this.queuedAddrs.has(key)) return;
		this.queuedAddrs.add(key);
		const buf = dumpRequest
			? encodeOsc(address, [{type: "s", value: "*"}])
			: encodeOsc(address);
		this.sendQueue.push({key, buf});
		this.pump();
	}

	/** 一度に大量の UDP を投げると取りこぼすので 2ms ごとに 8 パケットずつ送る */
	private pump() {
		if (this.pumpTimer) return;
		const step = () => {
			this.pumpTimer = null;
			const osc = this.osc;
			if (!osc) return;
			const {address, oscPort} = this.config;
			for (let i = 0; i < 8 && this.sendQueue.length > 0; i++) {
				const {key, buf} = this.sendQueue.shift()!;
				this.queuedAddrs.delete(key);
				osc.send(buf, oscPort, address, (err) => {
					if (err) this.patchStatus({lastError: `OSC 送信: ${err.message}`});
				});
			}
			if (this.sendQueue.length > 0) this.pumpTimer = setTimeout(step, 2);
		};
		this.pumpTimer = setTimeout(step, 0);
	}

	private pollSlow() {
		this.slowCycle++;
		this.enqueue("/?");
		for (const t of this.targets) {
			const base = `/${t.kind}/${t.index}`;
			this.enqueue(base, true);
			if (t.kind === "ch" || t.kind === "aux") {
				this.enqueue(`${base}/$name`);
				this.enqueue(`${base}/$col`);
			}
		}
	}

	private pollFast() {
		for (const t of this.targets) {
			const base = `/${t.kind}/${t.index}`;
			this.enqueue(`${base}/$mute`);
			this.enqueue(`${base}/$fdr`);
		}
	}

	private subscribeEvents() {
		// 仕様書の表記 "/*S~" の "~" は NUL バイトのこと。実アドレスは "/*S"
		this.enqueue("/*S");
		this.patchStatus({eventSubscription: true});
	}

	// ------------------------------------------------------------------
	// 受信処理
	// ------------------------------------------------------------------

	private handleOsc(m: OscMessage) {
		const now = Date.now();
		if (this.status.osc === "ok") this.status.oscLastRxAt = now;
		else this.patchStatus({osc: "ok", oscLastRxAt: now});

		if (m.address === "/?") {
			const v = m.args[0];
			if (typeof v === "string") this.patchStatus({consoleInfo: v});
			return;
		}

		const match = STRIP_ADDR.exec(m.address);
		if (!match) return;
		const kind = match[1] as StripKind;
		const index = Number(match[2]);
		const rest = match[3];
		// イベント購読時は画面に無いストリップの変更も届くので捨てる
		if (!this.watched.has(stripKey(kind, index))) return;
		const rec = this.getRecord(kind, index);
		rec.updatedAt = now;

		if (rest === undefined) {
			// ノードダンプ応答: 1 つの文字列引数
			const dump = m.args[0];
			if (typeof dump !== "string" || !dump.includes("=")) return;
			const flat = parseNodeDump(dump);
			const params: Record<string, string> = {};
			for (const [k, v] of Object.entries(flat)) {
				if (KEEP_PARAM.test(k)) params[k] = v;
			}
			rec.params = params;
			if ("name" in flat) rec.name = flat["name"] ?? "";
			if ("col" in flat) rec.color = toInt(flat["col"]);
			if ("mute" in flat) rec.mute = toInt(flat["mute"]) === 1;
			if ("fdr" in flat) rec.fader = parseDb(flat["fdr"]);
		} else {
			const v = oscValueString(m);
			if (v === undefined) return;
			switch (rest) {
				case "$name":
					rec.srcName = v;
					break;
				case "$col":
					rec.srcColor = toInt(v);
					break;
				case "$mute":
					rec.effMute = toInt(v);
					break;
				case "$fdr":
					rec.effFader = parseDb(v);
					break;
				case "name":
					rec.name = v;
					break;
				case "col":
					rec.color = toInt(v);
					break;
				case "mute":
					rec.mute = toInt(v) === 1;
					break;
				case "fdr":
					rec.fader = parseDb(v);
					break;
				default:
					// イベント購読で届く個別パラメータ (例: send/3/on)
					if (KEEP_PARAM.test(rest)) rec.params = {...rec.params, [rest]: v};
					else return;
			}
		}
		this.markDirty(rec);
	}

	private handleMeterPacket(msg: Buffer) {
		const parsed = parseMeterPacket(msg, METER_REPORT_ID, this.targets);
		if (!parsed) return;
		const now = Date.now();
		if (
			this.status.meter !== "ok" ||
			now - (this.status.meterLastRxAt ?? 0) > 500
		) {
			this.patchStatus({meter: "ok", meterLastRxAt: now});
		} else {
			this.status.meterLastRxAt = now;
		}
		for (const [t, v] of parsed) {
			this.pendingMeters[stripKey(t.kind, t.index)] = v;
		}
		if (!this.meterFlushTimer) {
			this.meterFlushTimer = setTimeout(() => {
				this.meterFlushTimer = null;
				const frame = this.pendingMeters;
				this.pendingMeters = {};
				this.emit("meters", frame);
			}, 33);
		}
	}

	private checkHealth() {
		const now = Date.now();
		const s = this.status;
		if (s.osc === "ok" && now - (s.oscLastRxAt ?? 0) > 3000) {
			this.patchStatus({osc: "waiting"});
		}
		if (s.meter === "ok" && now - (s.meterLastRxAt ?? 0) > 2000) {
			this.patchStatus({meter: "waiting"});
		}
		// 受信が途絶えたら最終受信時刻だけでも画面に送る
		this.emitStatus(true);
	}

	// ------------------------------------------------------------------
	// 状態管理
	// ------------------------------------------------------------------

	private getRecord(kind: StripKind, index: number): StripRecord {
		const key = stripKey(kind, index);
		let rec = this.strips.get(key);
		if (!rec) {
			rec = {
				kind,
				index,
				params: {},
				name: "",
				srcName: null,
				color: null,
				srcColor: null,
				mute: null,
				effMute: null,
				fader: null,
				effFader: null,
				updatedAt: 0,
				lastSerialized: "",
			};
			this.strips.set(key, rec);
		}
		return rec;
	}

	private toState(r: StripRecord): StripState {
		return {
			kind: r.kind,
			index: r.index,
			name: r.srcName || r.name,
			color: r.srcColor ?? r.color,
			mute: r.mute,
			effMute: r.effMute,
			fader: r.fader,
			effFader: r.effFader,
			params: r.params,
			updatedAt: r.updatedAt,
		};
	}

	/** 変化があったストリップだけを 50ms 単位でまとめて通知 */
	private markDirty(rec: StripRecord) {
		this.dirty.add(stripKey(rec.kind, rec.index));
		if (this.dirtyTimer) return;
		this.dirtyTimer = setTimeout(() => {
			this.dirtyTimer = null;
			const changed: StripState[] = [];
			for (const key of this.dirty) {
				const r = this.strips.get(key);
				if (!r) continue;
				const st = this.toState(r);
				const ser = JSON.stringify({...st, updatedAt: 0});
				if (ser === r.lastSerialized) continue;
				r.lastSerialized = ser;
				changed.push(st);
			}
			this.dirty.clear();
			if (changed.length > 0) this.emit("strips", changed);
		}, 50);
	}

	private patchStatus(patch: Partial<WingStatus>) {
		Object.assign(this.status, patch);
		this.emitStatus(false);
	}

	private emitStatus(force: boolean) {
		const s = this.getStatus();
		// 時刻だけの変化では送らない (checkHealth の 1 秒周期でまとめて送る)
		const json = JSON.stringify({...s, oscLastRxAt: 0, meterLastRxAt: 0});
		if (!force && json === this.lastStatusJson) return;
		this.lastStatusJson = json;
		this.emit("status", s);
	}

	private log(msg: string) {
		this.emit("log", msg);
	}
}

const toInt = (v: string | undefined): number | null => {
	if (v === undefined) return null;
	const n = Math.round(Number(v));
	return Number.isFinite(n) ? n : null;
};
