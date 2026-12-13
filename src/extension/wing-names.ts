import dgram from "dgram";

import type {NodeCG} from "./nodecg";
import {oscRead, parseOsc} from "./lib/osc";
import {STRIP_COUNTS, parseStrip, stripId} from "./lib/strip";

/**
 * WING の各ストリップの名前を OSC で読み、`audio-channel-names` replicant に入れる。
 * ダッシュボードで、走者や解説に割り当てるストリップを番号ではなく名前で選べるようにするため。
 *
 * - 対象は割り当てに使えるストリップ (ch 1..40 と aux 1..8)。キーは `ch/1` `aux/1`
 * - 読むのは `/<ストリップ>/$name` (卓に表示されている名前。入力ソースの名前を引き継いで
 *   いる場合はその名前) と `/<ストリップ>/name` (ストリップ自身に付けた名前)。前者を優先する。
 *   FW 2.0 の実機では `$name` に応答がなく、`name` だけが返る
 * - 名前はめったに変わらないので、10 秒ごとに読み直す。書き込みはしない
 * - wing.ts とは別の UDP ソケットを使う。OSC のイベント購読は使わない
 * - 応答がない間は、最後に読めた内容をそのまま残す
 */

const POLL_INTERVAL_MS = 10_000;
// 問い合わせを送ってから、応答をまとめて反映するまでの時間
const COLLECT_MS = 500;

export const wingNames = (nodecg: NodeCG) => {
	const log = new nodecg.Logger("wing-names");
	const configRep = nodecg.Replicant("audio-config");
	const namesRep = nodecg.Replicant("audio-channel-names");

	const destination = () => ({
		address: configRep.value?.address?.trim() ?? "",
		port: configRep.value?.oscPort ?? 2223,
	});

	// 今回の問い合わせで返ってきた名前。ストリップ → {表示名, 自身の名前}
	let replies = new Map<string, {effective?: string; own?: string}>();

	const socket = dgram.createSocket("udp4");
	socket.on("error", (err) => log.warn(`OSC UDP error: ${err.message}`));
	socket.on("message", (msg) => {
		const m = parseOsc(msg);
		const match = m && /^\/((?:ch|aux)\/\d+)\/(\$?)name$/.exec(m.addr);
		if (!m || !match) return;
		const ref = parseStrip(match[1]);
		const name = m.args.find((a): a is string => typeof a === "string");
		if (!ref || name === undefined) return;
		const id = stripId(ref);
		const reply = replies.get(id) ?? {};
		if (match[2] === "$") reply.effective = name.trim();
		else reply.own = name.trim();
		replies.set(id, reply);
	});
	socket.bind(0);

	let collectTimer: NodeJS.Timeout | null = null;

	const collect = () => {
		collectTimer = null;
		// 1 つも返ってこなければ、卓に届いていない。前の内容を残す
		if (replies.size === 0) return;
		const names: Record<string, string> = {...namesRep.value};
		// 以前の形式 (番号だけのキー) が残っていたら消す
		for (const key of Object.keys(names)) {
			if (!parseStrip(key)) delete names[key];
		}
		for (const [id, reply] of replies) {
			const name = reply.effective || reply.own || "";
			if (name) names[id] = name;
			else delete names[id];
		}
		const before = JSON.stringify(namesRep.value ?? {});
		if (JSON.stringify(names) !== before) {
			namesRep.value = names;
			log.info(`channel names updated (${Object.keys(names).length} named)`);
		}
	};

	const poll = () => {
		const {address, port} = destination();
		if (!address || collectTimer) return;
		replies = new Map();
		for (const [type, count] of Object.entries(STRIP_COUNTS)) {
			for (let index = 1; index <= count; index++) {
				for (const key of ["$name", "name"]) {
					socket.send(
						oscRead(`/${type}/${index}/${key}`),
						port,
						address,
						(err) => {
							if (err) log.debug(`OSC read failed: ${err.message}`);
						},
					);
				}
			}
		}
		collectTimer = setTimeout(collect, COLLECT_MS);
	};

	setInterval(poll, POLL_INTERVAL_MS);
	// 接続先を変えたら、すぐ読み直す
	let lastDestination = "";
	configRep.on("change", () => {
		const {address, port} = destination();
		const key = `${address}:${port}`;
		if (key === lastDestination) return;
		lastDestination = key;
		poll();
	});
};
