import net from "net";
import dgram from "dgram";
import {NodeCG} from "./nodecg";
import type {Studios} from "./studio";
import type {Studio} from "../nodecg/replicants";
import {oscActual, oscRead, parseOsc, type OscMessage} from "./lib/osc";
import {
	METER_TYPE,
	STRIP_TYPES,
	compareStrips,
	parseStrip,
	stripId,
	type StripRef,
} from "./lib/strip";

/**
 * BEHRINGER WING と通信して audio activity を判定し `audio-active` replicant を
 * 更新する。実機 (fw 2.0) で検証した公式仕様 (WING Remote Protocols V3.1.0-3)
 * に基づく実装。
 *
 * 取得経路は 2 系統:
 *   1. マイク音量 (runners / commentators)
 *      TCP 2222 のネイティブ プロトコル channel 3 (Meter Data Requests) で
 *      対象ストリップを subscribe し、UDP (meterRecvPort) に約 20Hz で届く
 *      バイナリ メーターパケットの input L/R を見る。閾値 + ヒステリシス + hold。
 *   2. ゲーム音 on-air (games)
 *      OSC 2223 で `/<ストリップ>/$mute`, `/<ストリップ>/$fdr` を 500ms 毎にポーリングし、
 *      ミュート解除 かつ フェーダーが上がっているかで判定。
 *      OSC のイベント購読 (`/*S`) は使わない。WING の購読は卓全体で 1 クライアント
 *      だけで、最後に要求したものが奪うため、同じ卓に繋ぐ他のツールと取り合いになる。
 *      ポーリングで 0.5 秒以内に反映されるので購読は不要。
 *      (`/<ストリップ>/main/<m>/{on,lvl}` も読み oscState に保持するが、実機では
 *       アクティブ状態と無関係に一定だったため判定には未使用。将来「フェーダーは
 *       上げるが配信には乗せない」運用を厳密に区別したくなった時の余地として残す)
 *
 * 設定はすべて replicant で持つ (bundleConfig には依存しない):
 *   - audio-config     : 接続先 / ポート / 閾値 / 配信 Main bus
 *   - studio:<id>      : audio にスタジオごとのストリップ割り当て (全スタジオを同時に判定する)
 *
 * 割り当てるストリップは `ch/25` (チャンネル) か `aux/1` (リモートのゲーム音などを
 * まとめた aux)。どちらもメーターと `$mute` / `$fdr` を同じ形で読める (実機で確認)。
 *   - audio-active     : スタジオごとの runners/commentators/games の ON/OFF (nameplate が購読)
 *   - audio-status     : 接続状態と、マイクのメーターの受信状態 (updateStatus 参照)
 *
 * 割り当ての書き込みは studio.ts が行う。
 * wing.ts は各スタジオの audio を真として subscribe を張り替えるだけ。
 */

/*
 * ── WING データ読み取り仕様 (WING Remote Protocols V3.1.0-3 より) ──
 *
 * ◆ ネイティブ バイナリ メータープロトコル (TCP 2222 / channel 3)
 *   - メーター要求コレクション: `0xdc <type> <index...> [<type> <index...>] 0xde`
 *       type 0xa0 = channel(1..40), 0xa1 aux, 0xa2 bus, 0xa3 main, 0xa4 matrix ...
 *       1 つのコレクションに種類を続けて書ける (実機で確認。値は書いた順に返る)。
 *   - インデックスは 0 始まり。バイト値 n = ストリップ n+1。
 *       例) `0xa0 0x00 0x01 0xa1 0x00` → ch 1, ch 2, aux 1 を要求。
 *       => 1 始まりの番号で扱う本実装は送信時に 1 を引く (buildSubscribe 参照)。
 *   - 受信パケット: `<report id (4B)><meter data ...>`。
 *   - メーター値は 2 バイト符号付き big-endian。レベル値は 1/256 dB
 *       (本実装は readInt16BE(...) / 256 で dBFS 換算)。
 *   - channel / aux / bus / main / matrix は 1 ch あたり 8 値、順序は (Table 5):
 *       [0] input L   [1] input R   [2] output L  [3] output R
 *       [4] gate key  [5] gate gain [6] dyn key   [7] dyn gain
 *     => マイク音量判定には input L/R ([0]/[1]) を使う。
 *     gate / dyn gain は 1/256 step で 1.0 (256) = 20 dB ゲインリダクション。
 *   - メーターは 5 秒でタイムアウト。維持には定期 renew (本実装 3 秒周期) が必要。
 *   - TCP は、WING が 10 秒間何も受信しないと切断される。メーターを要求しない間も
 *     何か送り続ける必要がある (buildKeepAlive 参照)。
 *
 * ◆ OSC (UDP 2223)
 *   - 値は [文字列, 正規化 float(0..1), 実値] の 3 引数で返る。
 *       例) `/ch/25/$fdr ["-0.5", 0.7363, -0.546875]`
 *       => 比較には実値 (= 最後の数値引数, oscActual()) を使う。
 *          レベルは実 dB、on / mute は 0|1。
 *   - ストリップは 1 始まり (`/ch/25/...` `/aux/1/...`)。バイナリ メーターの 0 始まりとは別系統。
 */

// ---- ネイティブ プロトコル (channel 3 = meters) ヘルパ ----------
// フレーム: 0xdf 0xd3 で channel 3 に切替。token は Table 4 (公式 p.94)。
const META = {
	channelSwitch3: () => Buffer.from([0xdf, 0xd3]),
};

const reqIdBytes = (id: number): Buffer =>
	Buffer.from([
		(id >> 24) & 0xff,
		(id >> 16) & 0xff,
		(id >> 8) & 0xff,
		id & 0xff,
	]);

// 受信ポート宣言: df d3 d3 <port hi> <port lo>
const buildDeclarePort = (port: number): Buffer =>
	Buffer.concat([
		META.channelSwitch3(),
		Buffer.from([0xd3, (port >> 8) & 0xff, port & 0xff]),
	]);

// メーター コレクション要求: df d3 d4 <reqid 4B> dc a0 <ch...> a1 <aux...> de
// 重要: 仕様 (Table 4) のインデックスは 0 始まり。
// バイト値 n = ストリップ n+1。よって番号から 1 を引いて送る。
// strips は種類ごとにまとまった順 (compareStrips) で渡す。値もこの順に返る
const buildSubscribe = (reqId: number, strips: StripRef[]): Buffer => {
	const parts: number[] = [];
	for (const type of STRIP_TYPES) {
		const indexes = strips.filter((s) => s.type === type).map((s) => s.index);
		if (indexes.length > 0)
			parts.push(METER_TYPE[type], ...indexes.map((i) => i - 1));
	}
	const collection =
		parts.length > 0 ? Buffer.from([0xdc, ...parts, 0xde]) : Buffer.alloc(0);
	return Buffer.concat([
		META.channelSwitch3(),
		Buffer.from([0xd4]),
		reqIdBytes(reqId),
		collection,
	]);
};

// renew (timeout 延長): df d3 d4 <reqid 4B>
const buildRenew = (reqId: number): Buffer =>
	Buffer.concat([
		META.channelSwitch3(),
		Buffer.from([0xd4]),
		reqIdBytes(reqId),
	]);

// TCP の維持: df d3 だけ。メーターの要求は延長しない
const buildKeepAlive = (): Buffer => META.channelSwitch3();

// メーターパケット parse。channel / aux は 1 本あたり 8 値。
//   uint32 report_id (BE) + int16[8 × N] (BE)、dBFS = value / 256
// 戻り値のキーは `ch/1` のようなストリップ
type ChannelMeter = {inputL: number; inputR: number};
const parseMeterPacket = (
	buf: Buffer,
	expectedReqId: number,
	strips: StripRef[],
): Record<string, ChannelMeter> | null => {
	if (buf.length < 4) return null;
	if (buf.readUInt32BE(0) !== expectedReqId) return null;
	const result: Record<string, ChannelMeter> = {};
	let offset = 4;
	for (const strip of strips) {
		if (offset + 16 > buf.length) break;
		const inputL = buf.readInt16BE(offset) / 256;
		const inputR = buf.readInt16BE(offset + 2) / 256;
		offset += 16; // 8 values × 2 byte
		result[stripId(strip)] = {inputL, inputR};
	}
	return result;
};

const REQ_ID = 2;

// WING の応答を確かめる問い合わせ (OSC `/?`) の間隔
const PING_INTERVAL_MS = 2000;
// WING からの応答・メーターがこの時間途絶えたら、届いていないとみなす
const RECEIVE_TIMEOUT_MS = 5000;
// 割り当てを変えた直後に届く、変更前の要求のメーターを受信状態に数えない時間
const STALE_METER_MS = 100;

export const wing = (nodecg: NodeCG, studios: Studios) => {
	const log = new nodecg.Logger("wing");

	const configRep = nodecg.Replicant("audio-config");
	const audioActiveRep = nodecg.Replicant("audio-active", {
		defaultValue: {},
	});
	const statusRep = nodecg.Replicant("audio-status");

	// --- 起動時リセット ---
	// 実行時状態 (active/status) は前回値が残ると誤表示の元なのでクリア。
	// 設定 (config / スタジオの割り当て) は永続値を維持する。
	audioActiveRep.value = {};
	statusRep.value = {
		state: "unconfigured",
		address: "",
		lastReceivedAt: null,
		connected: false,
		micCount: 0,
	};

	// audio-active のマイク判定用。表示用の時刻 (lastReplyAt / micMeterAt) とは分ける
	let lastMeterRecv = 0;

	// ---- 判定用ステート ----
	type MicKind = "runners" | "commentators";
	const micKinds: MicKind[] = ["runners", "commentators"];

	// ストリップ (`ch/1` など) → 最新メーター / OSC 状態
	const meterState: Record<string, ChannelMeter> = {};
	type GameState = {
		mainOn: boolean;
		mainLvl: number;
		effMute: number;
		effFdr: number;
	};
	const oscState: Record<string, Partial<GameState>> = {};

	type Assignment = Studio["audio"];

	// スタジオごとの判定。mic のヒステリシス / hold は kind ごとに
	// runner/commentator index で保持する
	const states = studios.map(({id, rep}) => ({
		id,
		assignment: (): Assignment =>
			rep.value?.audio ?? {runners: [], commentators: [], games: []},
		lastOver: {runners: [], commentators: []} as Record<MicKind, number[]>,
		micOn: {runners: [], commentators: []} as Record<MicKind, boolean[]>,
	}));

	const resetMics = (state: (typeof states)[number]) => {
		for (const kind of micKinds) {
			const {length} = state.assignment()[kind];
			state.micOn[kind] = Array(length).fill(false);
			state.lastOver[kind] = Array(length).fill(0);
		}
	};

	// 割り当てのうち、解釈できるストリップだけを重複なしで、種類・番号の順に返す
	const uniqueStrips = (ids: Array<string | null>): StripRef[] => {
		const map = new Map<string, StripRef>();
		for (const id of ids) {
			const ref = parseStrip(id);
			if (ref) map.set(stripId(ref), ref);
		}
		return [...map.values()].sort(compareStrips);
	};

	// 監視対象のマイク (全スタジオの runners ∪ commentators)。
	// これが meter collection の subscribe 対象 & パース順になる。
	const micStrips = (): StripRef[] => {
		return uniqueStrips(
			states.flatMap((state) => {
				const a = state.assignment();
				return [...a.runners, ...a.commentators];
			}),
		);
	};

	const gameStrips = (): StripRef[] =>
		uniqueStrips(states.flatMap((state) => state.assignment().games));

	let subscribedStrips: StripRef[] = [];

	// ---- active 再計算 ----
	const computeActive = ({
		assignment,
		micOn,
		lastOver,
	}: (typeof states)[number]) => {
		const cfg = configRep.value;
		const thresholdDb = cfg?.thresholdDb ?? -40;
		const hysteresisDb = cfg?.hysteresisDb ?? 3;
		const holdMs = cfg?.holdMs ?? 300;
		const mainSendThresholdDb = cfg?.mainSendThresholdDb ?? -60;
		const now = Date.now();
		const a = assignment();

		// mic (runners / commentators): メーター + ヒステリシス + hold
		for (const kind of micKinds) {
			const channels = a[kind];
			if (micOn[kind].length !== channels.length) {
				micOn[kind] = Array(channels.length).fill(false);
				lastOver[kind] = Array(channels.length).fill(0);
			}
			channels.forEach((id, idx) => {
				const ref = parseStrip(id);
				const m = ref ? meterState[stripId(ref)] : undefined;
				const db = m ? Math.max(m.inputL, m.inputR) : -Infinity;
				if (micOn[kind][idx]) {
					if (db >= thresholdDb - hysteresisDb) {
						lastOver[kind][idx] = now;
					} else if (now - (lastOver[kind][idx] ?? 0) > holdMs) {
						micOn[kind][idx] = false;
					}
				} else if (db >= thresholdDb) {
					micOn[kind][idx] = true;
					lastOver[kind][idx] = now;
				}
			});
		}

		// games: OSC 由来の on-air 判定 (即時反映、hold 不要)
		// 実機では /ch/N/main/1/on・lvl がアクティブ状態と無関係に一定だったため、
		// 「ミュート解除 かつ フェーダーが上がっている」で on-air を判定する。
		const games = a.games.map((id) => {
			const ref = parseStrip(id);
			if (!ref) return false;
			const s = oscState[stripId(ref)];
			if (!s) return false;
			return s.effMute === 0 && (s.effFdr ?? -Infinity) > mainSendThresholdDb;
		});

		return {
			runners: [...micOn.runners],
			commentators: [...micOn.commentators],
			games,
		};
	};

	const recomputeActive = () => {
		audioActiveRep.value = Object.fromEntries(
			states.map((state) => [state.id, computeActive(state)]),
		);
	};

	// ============ 接続マネージャ ============
	let tcp: net.Socket | null = null;
	let meterUdp: dgram.Socket | null = null;
	let oscUdp: dgram.Socket | null = null;
	let renewTimer: NodeJS.Timeout | null = null;
	let watchdog: NodeJS.Timeout | null = null;
	let reconnectTimer: NodeJS.Timeout | null = null;
	let oscPollTimer: NodeJS.Timeout | null = null;
	let reconnectDelay = 1000;
	let currentKey = "";
	let generation = 0; // 接続世代。張り直し後の旧コールバックを無視するため
	let pingTimer: NodeJS.Timeout | null = null;

	const clearTimers = () => {
		for (const t of [
			renewTimer,
			watchdog,
			reconnectTimer,
			oscPollTimer,
			pingTimer,
		]) {
			if (t) clearInterval(t as NodeJS.Timeout);
		}
		renewTimer = watchdog = reconnectTimer = oscPollTimer = pingTimer = null;
	};

	const teardown = () => {
		clearTimers();
		if (tcp) {
			tcp.removeAllListeners();
			tcp.destroy();
			tcp = null;
		}
		for (const s of [meterUdp, oscUdp]) {
			if (s) {
				try {
					s.removeAllListeners();
					s.close();
				} catch {
					/* noop */
				}
			}
		}
		meterUdp = oscUdp = null;
	};

	const cfgPorts = () => {
		const cfg = configRep.value;
		return {
			address: cfg?.address?.trim() ?? "",
			tcpPort: cfg?.tcpPort ?? 2222,
			oscPort: cfg?.oscPort ?? 2223,
			meterRecvPort: cfg?.meterRecvPort ?? 14135,
			streamingMainIndex: cfg?.streamingMainIndex ?? 1,
		};
	};

	// ---- audio-status ----
	let lastReplyAt = 0; // 今の接続で、WING から OSC の応答かメーターを最後に受けた時刻
	let micMeterAt = 0; // 今の接続・今の割り当てで、メーターを最後に受けた時刻
	let ignoreMetersUntil = 0; // これより前に届いたメーターは micMeterAt に数えない

	const resetReceived = () => {
		lastReplyAt = 0;
		micMeterAt = 0;
	};

	// 接続とマイクの状態を今の値から求め直す。
	// - 接続は TCP の確立だけでは判定しない。ケーブル抜けなどでは切断がすぐに
	//   検知されないため、WING から最近応答があったことも条件にする
	// - マイクの割り当ての有無は、メーターの到着ではなく本数 (micCount) で表す。
	//   割り当てを空にした後も、以前の要求のメーターがしばらく届くため
	const updateStatus = () => {
		const now = Date.now();
		const {address} = cfgPorts();
		const micCount = micStrips().length;
		const connected =
			address !== "" &&
			tcp?.readyState === "open" &&
			now - lastReplyAt <= RECEIVE_TIMEOUT_MS;
		const receiving =
			connected && micCount > 0 && now - micMeterAt <= RECEIVE_TIMEOUT_MS;
		const next = {
			state: !address
				? ("unconfigured" as const)
				: receiving
					? ("receiving" as const)
					: ("connecting" as const),
			address,
			lastReceivedAt: micMeterAt > 0 ? micMeterAt : null,
			connected,
			micCount,
		};
		const cur = statusRep.value;
		if (
			cur &&
			cur.state === next.state &&
			cur.address === next.address &&
			cur.lastReceivedAt === next.lastReceivedAt &&
			cur.connected === next.connected &&
			cur.micCount === next.micCount
		) {
			return;
		}
		statusRep.value = next;
	};

	// --- OSC: WING が応答するか確かめる。`/?` には `/*` で卓の情報が返る ---
	const sendPing = () => {
		const {address, oscPort} = cfgPorts();
		if (!address) return;
		oscUdp?.send(oscRead("/?"), oscPort, address, (err) => {
			if (err) log.debug(`OSC ping failed: ${err.message}`);
		});
	};

	const writeSubscribe = (sock: net.Socket) => {
		sock.write(buildDeclarePort(cfgPorts().meterRecvPort));
		sock.write(buildSubscribe(REQ_ID, subscribedStrips));
	};

	// --- メーター subscribe (TCP) を現在の assignment に合わせて張り直す ---
	const sendMeterSubscribe = () => {
		if (!tcp || tcp.destroyed) return;
		subscribedStrips = micStrips();
		// 空の要求は renew と同じバイト列になり、以前の要求を延長してしまう。
		// 送らずに、以前の要求がタイムアウトするのを待つ
		if (subscribedStrips.length === 0) {
			log.info("No mics assigned; not subscribing to meters");
			return;
		}
		try {
			writeSubscribe(tcp);
			log.info(
				`Subscribed to meters for [${subscribedStrips.map(stripId).join(", ")}]`,
			);
		} catch (err) {
			log.debug(`meter subscribe write failed: ${(err as Error).message}`);
		}
	};

	// --- OSC: ゲーム音のストリップの main 送り / mute / fader を読む (500ms ポーリング) ---
	const oscReadGameState = () => {
		if (!oscUdp) return;
		const {address, oscPort, streamingMainIndex} = cfgPorts();
		if (!address) return;
		const send = (addr: string) => {
			oscUdp?.send(oscRead(addr), oscPort, address, (err) => {
				if (err) log.debug(`OSC read failed (${addr}): ${err.message}`);
			});
		};
		for (const strip of gameStrips()) {
			const id = stripId(strip);
			send(`/${id}/main/${streamingMainIndex}/on`);
			send(`/${id}/main/${streamingMainIndex}/lvl`);
			send(`/${id}/$mute`);
			send(`/${id}/$fdr`);
		}
	};

	// OSC 受信メッセージを oscState に反映
	const handleOscMessage = (m: OscMessage) => {
		const {streamingMainIndex} = cfgPorts();
		// /<ストリップ>/main/<m>/on | /lvl
		// NOTE: mainOn / mainLvl は oscState に保持するが現状 on-air 判定では未使用。
		// 実機では配信 Main 送りがアクティブ状態と無関係に一定だったため
		// (recomputeActive の games 判定参照)、将来の厳密化に備えて読み続けている。
		const mainMatch = /^\/((?:ch|aux)\/\d+)\/main\/(\d+)\/(on|lvl)$/.exec(
			m.addr,
		);
		if (mainMatch) {
			const ref = parseStrip(mainMatch[1]);
			const mainIdx = Number(mainMatch[2]);
			if (!ref || mainIdx !== streamingMainIndex) return;
			const v = oscActual(m);
			if (typeof v !== "number") return;
			const s = (oscState[stripId(ref)] ??= {});
			if (mainMatch[3] === "on") s.mainOn = v >= 0.5;
			else s.mainLvl = v;
			recomputeActive();
			return;
		}
		// /<ストリップ>/$mute | /<ストリップ>/$fdr
		const effMatch = /^\/((?:ch|aux)\/\d+)\/\$(mute|fdr)$/.exec(m.addr);
		if (effMatch) {
			const ref = parseStrip(effMatch[1]);
			if (!ref) return;
			const v = oscActual(m);
			if (typeof v !== "number") return;
			const s = (oscState[stripId(ref)] ??= {});
			if (effMatch[2] === "mute") s.effMute = v;
			else s.effFdr = v;
			recomputeActive();
		}
	};

	const connect = () => {
		teardown();
		resetReceived();
		const {address, tcpPort, meterRecvPort} = cfgPorts();
		if (!address) {
			lastMeterRecv = 0;
			updateStatus();
			log.info("WING address not set; waiting for dashboard input.");
			return;
		}

		const gen = ++generation;
		const alive = () => gen === generation;
		updateStatus();

		// --- メーター UDP サーバ ---
		const mu = dgram.createSocket("udp4");
		meterUdp = mu;
		mu.on("message", (msg, rinfo) => {
			if (!alive()) return;
			const parsed = parseMeterPacket(msg, REQ_ID, subscribedStrips);
			if (!parsed) return;
			const now = Date.now();
			lastMeterRecv = now;
			Object.assign(meterState, parsed);
			// 接続先を変えた直後は、変更前の WING のメーターが同じポートに届くことがある。
			// 今つないでいる相手からのものだけを受信状態に数える
			if (rinfo.address === tcp?.remoteAddress) {
				lastReplyAt = now;
				if (subscribedStrips.length > 0 && now >= ignoreMetersUntil) {
					micMeterAt = now;
				}
				updateStatus();
			}
			recomputeActive();
		});
		mu.on("error", (err) => log.warn(`meter UDP error: ${err.message}`));
		mu.bind(meterRecvPort, () => {
			if (alive()) log.info(`Meter UDP listening on :${meterRecvPort}`);
		});

		// --- OSC UDP ソケット ---
		const ou = dgram.createSocket("udp4");
		oscUdp = ou;
		ou.on("message", (msg) => {
			if (!alive()) return;
			const m = parseOsc(msg);
			if (!m) return;
			// このソケットは接続ごとに作り直すので、届くのは今の接続先の応答だけ
			lastReplyAt = Date.now();
			updateStatus();
			handleOscMessage(m);
		});
		ou.on("error", (err) => log.warn(`OSC UDP error: ${err.message}`));
		ou.bind(0, () => {
			if (!alive()) return;
			sendPing();
			oscReadGameState();
			log.info("OSC polling active");
		});

		// --- TCP コネクション (ネイティブ プロトコル) ---
		const sock = net.createConnection({host: address, port: tcpPort}, () => {
			if (!alive()) return;
			reconnectDelay = 1000;
			sendMeterSubscribe();
			updateStatus();
			// renew: meter は 5s timeout なので 3s 周期
			renewTimer = setInterval(() => {
				if (alive() && tcp && !tcp.destroyed) {
					try {
						if (subscribedStrips.length === 0) {
							// renew せず、TCP が切られないための送信だけを行う
							tcp.write(buildKeepAlive());
						} else if (Date.now() - micMeterAt > RECEIVE_TIMEOUT_MS) {
							// 通信が一時的に途絶えて要求がタイムアウトしていると、
							// renew では復活しないので、要求全体を送り直す
							writeSubscribe(tcp);
						} else {
							tcp.write(buildRenew(REQ_ID));
						}
					} catch {
						/* noop */
					}
				}
			}, 3000);
		});
		tcp = sock;
		// 受信データは使わないが、読み捨てないと溜まったデータの後ろの切断に気付けない
		sock.resume();

		sock.on("error", (err) => {
			if (alive()) log.warn(`TCP error: ${err.message}`);
		});
		sock.on("close", () => {
			if (!alive()) return;
			log.warn(`TCP closed; reconnecting in ${reconnectDelay}ms`);
			scheduleReconnect();
		});

		// --- OSC poll: ゲーム音の main/mute/fdr を 500ms 毎に読み直して
		//     on-air を最新化する (イベント購読 /*S は使わない。ヘッダ参照) ---
		oscPollTimer = setInterval(() => {
			if (!alive()) return;
			oscReadGameState();
			// 応答やメーターが途絶えたことを反映する
			updateStatus();
		}, 500);

		pingTimer = setInterval(() => {
			if (alive()) sendPing();
		}, PING_INTERVAL_MS);

		// --- watchdog: メーターが 5s 途絶えたらマイクの発光を消す ---
		watchdog = setInterval(() => {
			if (!alive()) return;
			if (lastMeterRecv > 0 && Date.now() - lastMeterRecv > 5000) {
				states.forEach(resetMics);
				recomputeActive();
			}
		}, 2000);
	};

	const scheduleReconnect = () => {
		clearTimers();
		if (tcp) {
			tcp.removeAllListeners();
			tcp.destroy();
			tcp = null;
		}
		resetReceived();
		updateStatus();
		const delay = reconnectDelay;
		reconnectDelay = Math.min(reconnectDelay * 2, 16000);
		reconnectTimer = setTimeout(
			() => connect(),
			delay,
		) as unknown as NodeJS.Timeout;
	};

	// ---- assignment 変更で subscribe を張り替え ----
	const micKey = () => micStrips().map(stripId).join(",");
	let currentMicKey = micKey();
	for (const [index, {rep}] of studios.entries()) {
		const audioKey = () => JSON.stringify(rep.value?.audio);
		let currentAudioKey = audioKey();
		rep.on("change", () => {
			// タイマーが動いている間は毎秒呼ばれるので、割り当てが変わったときだけ進む
			const newAudioKey = audioKey();
			if (newAudioKey === currentAudioKey) return;
			currentAudioKey = newAudioKey;

			// 監視するマイクが変わったら、以前の割り当ての受信時刻を引き継がない。
			// ゲーム音だけの変更では、受信中の表示を途切れさせない
			const key = micKey();
			if (key !== currentMicKey) {
				currentMicKey = key;
				micMeterAt = 0;
				ignoreMetersUntil = Date.now() + STALE_METER_MS;
			}
			// 監視するストリップが変わったら meter subscribe と OSC read を更新
			const state = states[index];
			if (state) resetMics(state);
			sendMeterSubscribe();
			updateStatus();
			oscReadGameState();
			recomputeActive();
		});
	}

	// ---- config 変更で接続情報が変わったら張り直す ----
	const keyOf = () => {
		const {address, tcpPort, oscPort, meterRecvPort} = cfgPorts();
		return `${address}|${tcpPort}|${oscPort}|${meterRecvPort}`;
	};
	configRep.on("change", () => {
		const key = keyOf();
		if (key !== currentKey) {
			currentKey = key;
			connect();
		} else {
			// 閾値や streamingMainIndex だけの変更でも再計算
			oscReadGameState();
			recomputeActive();
		}
	});

	currentKey = keyOf();
	connect();
};
