import dgram from "dgram";
import {setTimeout as sleep} from "timers/promises";

import type {NodeCG} from "./nodecg";
import {FADER_MAX_DB, FADER_MIN_DB} from "./lib/fader";
import {
	oscActual,
	oscRead,
	oscWriteFloat,
	oscWriteInt,
	parseOsc,
} from "./lib/osc";
import {DECKS, busOfSeat, isSeat, stripsOfDeck} from "./lib/personal-mix";
import {parseStrip, stripId} from "./lib/strip";

/**
 * 席のタブレット (graphics/personal-mix.html) から、その席のヘッドホンに送る音量を変える。
 *
 * - 動かすのは、各ストリップから席のバスへの送り (`/<ストリップ>/send/<バス>/{lvl,on}`) だけ。
 *   ストリップ自身のフェーダー (`fdr`) には触らないので、配信の音量は変わらない
 * - 変えられるのは、その卓のゲームに割り当てられているストリップだけ
 * - 送りの現在値を約 1 秒ごとに読み、`personal-mix` replicant に入れる。配信卓側で
 *   動かした分もタブレットに反映される。OSC のイベント購読は使わない (wing.ts と同じ理由)
 */

const POLL_INTERVAL_MS = 1000;
// 問い合わせは最大で 240 件 (10 ストリップ × 6 席 × 2 卓 × lvl/on) になる。
// 一度に送ると取りこぼしやすいので、少しずつ送る
const POLL_CHUNK = 8;
const POLL_CHUNK_INTERVAL_MS = 20;
// 書き込みの直前に読んだ古い値が後から届いても、この間は無視する
const IGNORE_REPLY_MS = 300;
// 書き込みは UDP で応答がない。最後の値だけもう一度送り、取りこぼしに備える
const RESEND_MS = 100;

type Send = {db: number; on: boolean};

export const wingPersonalMix = (nodecg: NodeCG) => {
	const log = new nodecg.Logger("wing-personal-mix");
	const configRep = nodecg.Replicant("audio-config");
	const assignmentRep = nodecg.Replicant("audio-assignment");
	const statusRep = nodecg.Replicant("audio-status");
	const mixRep = nodecg.Replicant("personal-mix", {
		persistent: false,
		defaultValue: {},
	});
	// 前回起動時の値は、いまの卓の状態とは限らない
	mixRep.value = {};

	const destination = () => ({
		address: configRep.value?.address?.trim() ?? "",
		port: configRep.value?.oscPort ?? 2223,
	});

	const sendAddress = (bus: number, strip: string, key: "lvl" | "on") =>
		`/${strip}/send/${bus}/${key}`;

	// 画面に出す送り。バス → ストリップ
	const targets = (): Map<number, Set<string>> => {
		const result = new Map<number, Set<string>>();
		for (const deck of DECKS) {
			const strips = stripsOfDeck(assignmentRep.value, deck);
			const preset = configRep.value?.decks?.[deck];
			const buses = [
				...(preset?.runnerBuses ?? []),
				...(preset?.commentatorBuses ?? []),
			];
			for (const bus of buses) {
				const set = result.get(bus) ?? new Set();
				for (const strip of strips) set.add(strip);
				result.set(bus, set);
			}
		}
		return result;
	};

	// lvl と on は別々に届くので、両方そろうまでここに持つ
	const known = new Map<string, Partial<Send>>();
	const lastWriteAt = new Map<string, number>();

	const update = (bus: number, strip: string, patch: Partial<Send>) => {
		const key = `${bus}|${strip}`;
		const send = {...known.get(key), ...patch};
		known.set(key, send);
		const {db, on} = send;
		if (db === undefined || on === undefined || !mixRep.value) return;
		const sends = mixRep.value[bus];
		if (!sends) {
			mixRep.value[bus] = {[strip]: {db, on}};
			return;
		}
		const current = sends[strip];
		if (current?.db === db && current.on === on) return;
		sends[strip] = {db, on};
	};

	// 画面に出さなくなった送りを消す。残すと、次に使うときに古い値が出てしまう
	const prune = () => {
		const wanted = targets();
		for (const key of known.keys()) {
			const [bus, strip] = key.split("|");
			if (!wanted.get(Number(bus))?.has(strip ?? "")) known.delete(key);
		}
		const mix = mixRep.value ?? {};
		const next: typeof mix = {};
		for (const [bus, sends] of Object.entries(mix)) {
			const kept = Object.entries(sends).filter(([strip]) =>
				wanted.get(Number(bus))?.has(strip),
			);
			if (kept.length > 0) {
				next[bus] = Object.fromEntries(
					kept.map(([strip, {db, on}]) => [strip, {db, on}]),
				);
			}
		}
		if (JSON.stringify(next) !== JSON.stringify(mix)) mixRep.value = next;
	};

	const socket = dgram.createSocket("udp4");
	socket.on("error", (err) => log.warn(`OSC UDP error: ${err.message}`));
	socket.on("message", (msg) => {
		const m = parseOsc(msg);
		const match =
			m && /^\/((?:ch|aux)\/\d+)\/send\/(\d+)\/(lvl|on)$/.exec(m.addr);
		if (!m || !match) return;
		const ref = parseStrip(match[1]);
		const value = oscActual(m);
		if (!ref || value === undefined) return;
		const strip = stripId(ref);
		const bus = Number(match[2]);
		if (!targets().get(bus)?.has(strip)) return;
		if (Date.now() - (lastWriteAt.get(m.addr) ?? 0) < IGNORE_REPLY_MS) return;
		update(bus, strip, match[3] === "lvl" ? {db: value} : {on: value >= 0.5});
	});
	socket.bind(0);

	const transmit = (packet: Buffer) => {
		const {address, port} = destination();
		if (!address) return;
		socket.send(packet, port, address, (err) => {
			if (err) log.debug(`OSC send failed: ${err.message}`);
		});
	};

	const resendTimers = new Map<string, NodeJS.Timeout>();
	const write = (addr: string, packet: Buffer) => {
		lastWriteAt.set(addr, Date.now());
		transmit(packet);
		clearTimeout(resendTimers.get(addr));
		resendTimers.set(
			addr,
			setTimeout(() => {
				resendTimers.delete(addr);
				transmit(packet);
			}, RESEND_MS),
		);
	};

	const poll = async () => {
		for (;;) {
			const startedAt = Date.now();
			const addresses = [...targets()].flatMap(([bus, strips]) =>
				[...strips].flatMap((strip) => [
					sendAddress(bus, strip, "lvl"),
					sendAddress(bus, strip, "on"),
				]),
			);
			for (let i = 0; i < addresses.length; i += POLL_CHUNK) {
				for (const addr of addresses.slice(i, i + POLL_CHUNK)) {
					transmit(oscRead(addr));
				}
				await sleep(POLL_CHUNK_INTERVAL_MS);
			}
			await sleep(Math.max(0, startedAt + POLL_INTERVAL_MS - Date.now()));
		}
	};
	void poll();

	nodecg.listenFor("personalMix:set", ({seat, strip, db, on}) => {
		if (!isSeat(seat)) return;
		const bus = busOfSeat(configRep.value, seat);
		// 卓が切り替わった直後に、切り替わる前の画面から届くことがある
		if (
			bus === null ||
			!stripsOfDeck(assignmentRep.value, seat.deck).includes(strip) ||
			!statusRep.value?.connected
		) {
			log.debug(`ignored: ${JSON.stringify({seat, strip, db, on})}`);
			return;
		}
		if (typeof db === "number" && Number.isFinite(db)) {
			const level = Math.min(FADER_MAX_DB, Math.max(FADER_MIN_DB, db));
			const addr = sendAddress(bus, strip, "lvl");
			write(addr, oscWriteFloat(addr, level));
			update(bus, strip, {db: level});
		}
		if (typeof on === "boolean") {
			const addr = sendAddress(bus, strip, "on");
			write(addr, oscWriteInt(addr, on ? 1 : 0));
			update(bus, strip, {on});
		}
	});

	assignmentRep.on("change", prune);
	let lastDestination = "";
	configRep.on("change", () => {
		const {address, port} = destination();
		const key = `${address}:${port}`;
		if (key !== lastDestination) {
			lastDestination = key;
			// 別の卓の値を引き継がない
			known.clear();
			for (const timer of resendTimers.values()) clearTimeout(timer);
			resendTimers.clear();
			mixRep.value = {};
			return;
		}
		prune();
	});
};
