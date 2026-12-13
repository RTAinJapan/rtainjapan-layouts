import dgram from "dgram";

import type {NodeCG} from "./nodecg";
import {oscActual, oscRead, oscWriteFloat, parseOsc} from "./lib/osc";
import {
	dbToPosition,
	fadeCurves,
	positionToDb,
	type FadeCurve,
} from "./lib/fader";

/**
 * WING のフェーダーを OSC で読み書きし、時間をかけて動かす。
 *
 * - 対象は `ch/37` `bus/5` `dca/1` のようなストリップ。`/<ストリップ>/fdr` に
 *   dB の float を書く (WING Remote Protocols「Writing (Set) Parameter」)。
 * - wing.ts とは別の UDP ソケットを使う。WING は問い合わせ元のポートに答えるので、
 *   wing.ts のポーリングの応答と混ざらない。
 * - WING は書き込みに応答を返さず、UDP なので届いた保証もない。動かし終えたら
 *   読み返して、目標と違えば書き直す。
 */

export type FaderRamp = {
	// 警告に出す名前 (「BGM」など)
	label: string;
	// `ch/37` のようなストリップ
	target: string;
	fromDb: number;
	toDb: number;
};

// フェード中に値を書く間隔。500ms のフェードで 25 段になる
const TICK_MS = 20;
const READ_TIMEOUT_MS = 150;
// 動かし終えてから読み返すまでの待ち時間と、書き直す回数
const VERIFY_DELAY_MS = 80;
const VERIFY_ATTEMPTS = 3;
// -90 dB 以下はフェーダー位置 0 (-oo) として扱う
const BOTTOM_DB = -90;
// 卓はフェーダーを 1024 段に丸めるので、その分のずれは同じ位置とみなす
const SAME_LEVEL_DB = 0.5;

const sameLevel = (a: number, b: number) =>
	(a <= BOTTOM_DB && b <= BOTTOM_DB) || Math.abs(a - b) <= SAME_LEVEL_DB;

const formatDb = (db: number) =>
	db <= BOTTOM_DB ? "-oo" : `${(Math.round(db * 10) / 10).toFixed(1)} dB`;

const sleep = (ms: number) =>
	new Promise<void>((resolve) => setTimeout(resolve, ms));

export const createWingFader = (nodecg: NodeCG) => {
	const log = new nodecg.Logger("wing-fader");
	const configRep = nodecg.Replicant("audio-config");

	const destination = () => {
		const cfg = configRep.value;
		return {
			address: cfg?.address?.trim() ?? "",
			port: cfg?.oscPort ?? 2223,
		};
	};

	// 読み取りの応答待ち。OSC アドレス → 待っている側
	const waiting = new Map<string, Set<(db: number) => void>>();

	const socket = dgram.createSocket("udp4");
	socket.on("error", (err) => log.warn(`OSC UDP error: ${err.message}`));
	socket.on("message", (msg) => {
		const m = parseOsc(msg);
		if (!m) return;
		const db = oscActual(m);
		if (typeof db !== "number") return;
		const resolvers = waiting.get(m.addr);
		if (!resolvers) return;
		waiting.delete(m.addr);
		for (const resolve of resolvers) resolve(db);
	});
	socket.bind(0);

	const send = (packet: Buffer) => {
		const {address, port} = destination();
		if (!address) return;
		socket.send(packet, port, address, (err) => {
			if (err) log.debug(`OSC send failed: ${err.message}`);
		});
	};

	const faderAddress = (target: string) => `/${target}/fdr`;

	const write = (target: string, db: number) => {
		send(oscWriteFloat(faderAddress(target), db));
	};

	/** フェーダーの現在値 (dB)。応答がなければ null */
	const read = (target: string): Promise<number | null> => {
		if (!destination().address) return Promise.resolve(null);
		const addr = faderAddress(target);
		return new Promise((resolve) => {
			const resolvers = waiting.get(addr) ?? new Set();
			waiting.set(addr, resolvers);
			const onReply = (db: number) => {
				clearTimeout(timer);
				resolve(db);
			};
			const timer = setTimeout(() => {
				resolvers.delete(onReply);
				if (resolvers.size === 0 && waiting.get(addr) === resolvers) {
					waiting.delete(addr);
				}
				resolve(null);
			}, READ_TIMEOUT_MS);
			resolvers.add(onReply);
			send(oscRead(addr));
		});
	};

	let generation = 0;
	let tickTimer: NodeJS.Timeout | null = null;
	// 動かしている途中のフェードを、待っている側に「止めた」と伝える
	let settleRunning: (() => void) | null = null;

	/** 動かしている途中のフェードを止める。フェーダーはその位置に残る */
	const cancel = () => {
		generation++;
		if (tickTimer) clearInterval(tickTimer);
		tickTimer = null;
		settleRunning?.();
		settleRunning = null;
	};

	// 目標に着いているか読み返し、違えば書き直す。確認できなかったものを警告で返す
	const verify = async (
		ramps: FaderRamp[],
		alive: () => boolean,
	): Promise<string[]> => {
		let remaining = ramps;
		let results: Array<number | null> = [];
		for (let attempt = 0; attempt < VERIFY_ATTEMPTS; attempt++) {
			await sleep(VERIFY_DELAY_MS);
			if (!alive()) return [];
			results = await Promise.all(remaining.map((r) => read(r.target)));
			if (!alive()) return [];
			const failed = remaining
				.map((ramp, i) => ({ramp, actual: results[i] ?? null}))
				.filter(
					({ramp, actual}) => actual === null || !sameLevel(actual, ramp.toDb),
				);
			remaining = failed.map(({ramp}) => ramp);
			results = failed.map(({actual}) => actual);
			if (remaining.length === 0) return [];
			for (const ramp of remaining) write(ramp.target, ramp.toDb);
		}
		// 応答がなかったものは、ストリップごとではなく 1 件にまとめる
		const name = (ramp: FaderRamp) => `${ramp.label} (${ramp.target})`;
		const silent = remaining.filter((_, i) => (results[i] ?? null) === null);
		const warnings = remaining.flatMap((ramp, i) => {
			const actual = results[i] ?? null;
			return actual === null
				? []
				: [
						`${name(ramp)}: フェーダーが ${formatDb(actual)} です (目標 ${formatDb(ramp.toDb)})`,
					];
		});
		if (silent.length > 0) {
			warnings.push(
				`WING から応答がなく、フェーダーを確認できません: ${silent.map(name).join("、")}`,
			);
		}
		return warnings;
	};

	/**
	 * フェーダーを durationMs かけて動かす。動かし終えて確認まで済んだら、
	 * 確認できなかったストリップの警告を返す。前のフェードが途中なら止めてから始める。
	 * 途中で cancel() されたら空の配列を返す。
	 */
	const run = (
		ramps: FaderRamp[],
		durationMs: number,
		curves: {fadeIn: FadeCurve; fadeOut: FadeCurve},
	): Promise<string[]> => {
		cancel();
		const current = generation;
		const alive = () => current === generation;

		// すでに目標にあるフェーダーには触らない
		const moving = ramps
			.filter((r) => !sameLevel(r.fromDb, r.toDb))
			.map((ramp) => {
				const from = dbToPosition(ramp.fromDb);
				const to = dbToPosition(ramp.toDb);
				return {
					ramp,
					from,
					to,
					curve: fadeCurves[to > from ? curves.fadeIn : curves.fadeOut],
					lastDb: Number.NaN,
				};
			});
		if (moving.length === 0) return Promise.resolve([]);

		return new Promise((resolve) => {
			settleRunning = () => resolve([]);
			const startedAt = Date.now();
			const tick = () => {
				if (!alive()) return;
				const elapsed = Date.now() - startedAt;
				const done = durationMs <= 0 || elapsed >= durationMs;
				for (const m of moving) {
					const db = done
						? m.ramp.toDb
						: positionToDb(
								m.from + (m.to - m.from) * m.curve(elapsed / durationMs),
							);
					if (db !== m.lastDb) {
						write(m.ramp.target, db);
						m.lastDb = db;
					}
				}
				if (done) {
					if (tickTimer) clearInterval(tickTimer);
					tickTimer = null;
					void verify(
						moving.map((m) => m.ramp),
						alive,
					).then((warnings) => {
						if (!alive()) return;
						settleRunning = null;
						resolve(warnings);
					});
				}
			};
			// 経過は時計から求めるので、タイマーが遅れても終わる時刻はずれない
			tickTimer = setInterval(tick, TICK_MS);
			tick();
		});
	};

	return {read, run, cancel};
};

export type WingFader = ReturnType<typeof createWingFader>;
