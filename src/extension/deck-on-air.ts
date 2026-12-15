import dgram from "dgram";
import express from "express";

import type {NodeCG} from "./nodecg";
import {oscActual, oscRead, parseOsc} from "./lib/osc";
import {
	DECK_KEYS,
	addressesOf,
	judgeDeck,
	type DeckJudgement,
	type DeckKey,
} from "./lib/deck-on-air";

/**
 * A 卓 / B 卓の音が配信に乗っているか (on-air) を判定し、`deck-on-air` replicant と
 * HTTP (`/rchan/deck-on-air`) で知らせる。卓に置く Rちゃんのライトは、卓の PC の
 * 中継 (tools/rchan/relay) がこの HTTP を読んで USB で点ける。
 *
 * - 見るのはシーン切替の設定 (audio-config.sceneFade.strips.deckA / deckB) の
 *   ストリップ。シーン切替で上げ下げしている「卓の音をまとめたストリップ」なので、
 *   これが上がっていれば、その卓の音が配信に出ている
 * - WING には書き込まない。OSC で 500ms ごとに問い合わせるだけで、イベント購読
 *   (`/*S`) は使わない (wing.ts と同じ理由)。wing.ts とは別の UDP ソケットを使うので
 *   応答は混ざらない
 * - on の条件はゲーム音と同じ: ミュート解除 かつ フェーダーが
 *   audio-config.mainSendThresholdDb より上
 * - 値が STALE_MS 届かないときは off ではなく unknown にする (ライトは点滅)
 */

const POLL_MS = 500;
const STALE_MS = 2000;

const TEXT_OF = {on: "ON", off: "OFF", unknown: "UNKNOWN"} as const;

const sameJudgement = (a: DeckJudgement | undefined, b: DeckJudgement) =>
	a !== undefined &&
	a.state === b.state &&
	a.reason === b.reason &&
	a.target === b.target &&
	a.fdrDb === b.fdrDb &&
	a.mute === b.mute;

export const deckOnAir = (nodecg: NodeCG) => {
	const log = new nodecg.Logger("deck-on-air");
	const configRep = nodecg.Replicant("audio-config");
	const deckOnAirRep = nodecg.Replicant("deck-on-air", {persistent: false});

	// OSC アドレス → 最後に受け取った値と時刻
	const received = new Map<string, {value: number; at: number}>();

	const settings = () => {
		const cfg = configRep.value;
		return {
			address: cfg?.address?.trim() ?? "",
			port: cfg?.oscPort ?? 2223,
			thresholdDb: cfg?.mainSendThresholdDb ?? -60,
			targets: {
				A: cfg?.sceneFade?.strips?.deckA?.target ?? "",
				B: cfg?.sceneFade?.strips?.deckB?.target ?? "",
			} satisfies Record<DeckKey, string>,
		};
	};

	const recompute = () => {
		const {address, thresholdDb, targets} = settings();
		const now = Date.now();
		const next = Object.fromEntries(
			DECK_KEYS.map((deck) => [
				deck,
				judgeDeck({
					address,
					target: targets[deck],
					received,
					now,
					thresholdDb,
					staleMs: STALE_MS,
				}),
			]),
		) as Record<DeckKey, DeckJudgement>;

		const cur = deckOnAirRep.value;
		if (DECK_KEYS.every((deck) => sameJudgement(cur?.[deck], next[deck]))) {
			return;
		}
		for (const deck of DECK_KEYS) {
			if (cur?.[deck]?.state !== next[deck].state) {
				log.info(
					`${deck}卓: ${next[deck].state}${next[deck].reason ? ` (${next[deck].reason})` : ""}`,
				);
			}
		}
		deckOnAirRep.value = next;
	};

	const socket = dgram.createSocket("udp4");
	socket.on("error", (err) => log.warn(`OSC UDP error: ${err.message}`));
	socket.on("message", (msg) => {
		const m = parseOsc(msg);
		if (!m) return;
		const v = oscActual(m);
		if (typeof v !== "number") return;
		received.set(m.addr, {value: v, at: Date.now()});
	});
	socket.bind(0);

	const poll = () => {
		const {address, port, targets} = settings();
		if (address) {
			const addrs = new Set(
				DECK_KEYS.flatMap((deck) => addressesOf(targets[deck])),
			);
			for (const addr of addrs) {
				socket.send(oscRead(addr), port, address, (err) => {
					if (err) log.debug(`OSC read failed (${addr}): ${err.message}`);
				});
			}
		}
		recompute();
	};

	// 接続先が変わったら、前の卓の値を使わない
	let lastDestination = "";
	configRep.on("change", () => {
		const {address, port} = settings();
		const destination = `${address}:${port}`;
		if (destination !== lastDestination) {
			lastDestination = destination;
			received.clear();
		}
		recompute();
	});

	setInterval(poll, POLL_MS);
	poll();

	// ---- HTTP: 卓の PC の中継が読む ----
	// GET /rchan/deck-on-air       → replicant の値 (JSON)
	// GET /rchan/deck-on-air/A     → `ON` / `OFF` / `UNKNOWN` (text)
	const basePath = "/rchan";
	const router = express();
	router.get("/deck-on-air", (_req, res) => {
		res.set("Cache-Control", "no-store").json(deckOnAirRep.value);
	});
	router.get("/deck-on-air/:deck", (req, res) => {
		const deck = req.params.deck.toUpperCase();
		if (deck !== "A" && deck !== "B") {
			res.status(404).type("text/plain").send("UNKNOWN DECK\n");
			return;
		}
		const state = deckOnAirRep.value?.[deck]?.state ?? "unknown";
		res.set("Cache-Control", "no-store").type("text/plain");
		res.send(`${TEXT_OF[state]}\n`);
	});
	nodecg.mount(basePath, router);
	log.info(
		`Mounted deck on-air API to: ${new URL(
			`${basePath}/deck-on-air`,
			`${nodecg.config.ssl ? "https" : "http"}://${nodecg.config.baseURL}`,
		)}`,
	);
};
