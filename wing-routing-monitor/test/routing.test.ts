import {test} from "node:test";
import assert from "node:assert/strict";
import {
	dbToFader,
	estimateFlowDb,
	resolveSend,
	sendPrefix,
} from "../src/shared/routing";
import {normalizeConfig, createDefaultConfig} from "../src/shared/config";
import type {StripState} from "../src/shared/types";

const strip = (
	params: Record<string, string>,
	patch: Partial<StripState> = {},
): StripState => ({
	kind: "ch",
	index: 1,
	name: "",
	color: 1,
	mute: false,
	effMute: 0,
	fader: 0,
	effFader: 0,
	params,
	updatedAt: 0,
	...patch,
});

test("sendPrefix: 経路の有無", () => {
	assert.equal(sendPrefix("ch", 1, "bus", 3), "send/3");
	assert.equal(sendPrefix("ch", 1, "main", 2), "main/2");
	assert.equal(sendPrefix("ch", 1, "mtx", 4), "send/MX4");
	assert.equal(sendPrefix("bus", 3, "bus", 3), null);
	assert.equal(sendPrefix("bus", 2, "bus", 3), "send/3");
	assert.equal(sendPrefix("main", 1, "bus", 3), null);
	assert.equal(sendPrefix("main", 1, "main", 2), null);
	assert.equal(sendPrefix("main", 1, "mtx", 2), "send/MX2");
});

test("resolveSend: ch → bus", () => {
	const s = strip({
		"send/3/on": "1",
		"send/3/lvl": "-6.0",
		"send/3/mode": "POST",
		"send/3/pon": "0",
		"send/4/on": "1",
		"send/4/lvl": "-oo",
		"send/4/mode": "PRE",
	});
	const a = resolveSend(s, "ch", 1, "bus", 3);
	assert.equal(a.active, true);
	assert.equal(a.level, -6);
	assert.equal(a.tap, "POST");
	const b = resolveSend(s, "ch", 1, "bus", 4);
	assert.equal(b.on, true);
	assert.equal(b.active, false, "レベル -∞ は送られない扱い");
	const c = resolveSend(s, "ch", 1, "bus", 5);
	assert.equal(c.known, false);
});

test("resolveSend: main 送りは pre スイッチでタップを決める", () => {
	const s = strip({"main/1/on": "1", "main/1/lvl": "0.0", "main/1/pre": "1"});
	const r = resolveSend(s, "ch", 1, "main", 1);
	assert.equal(r.active, true);
	assert.equal(r.tap, "PRE");
});

test("estimateFlowDb: ミュート / pre always on", () => {
	const params = {
		"send/1/on": "1",
		"send/1/lvl": "-10",
		"send/1/mode": "PRE",
		"send/1/pon": "0",
	};
	const meter: [number, number, number, number] = [-20, -22, -40, -40];
	const s = strip(params);
	const send = resolveSend(s, "ch", 1, "bus", 1);
	assert.equal(
		estimateFlowDb(s, meter, send),
		-30,
		"PRE は入力メーター + センド",
	);

	const muted = strip(params, {effMute: 1});
	assert.equal(estimateFlowDb(muted, meter, send), null);

	const pon = strip({...params, "send/1/pon": "1"}, {effMute: 1});
	const sendPon = resolveSend(pon, "ch", 1, "bus", 1);
	assert.equal(estimateFlowDb(pon, meter, sendPon), -30);

	const post = strip({...params, "send/1/mode": "POST"});
	const sendPost = resolveSend(post, "ch", 1, "bus", 1);
	assert.equal(
		estimateFlowDb(post, meter, sendPost),
		-50,
		"POST は出力メーター + センド",
	);
});

test("dbToFader: WING の正規化値と一致", () => {
	assert.equal(dbToFader(0), 0.75);
	assert.equal(dbToFader(-2), 0.7);
	assert.equal(dbToFader(3), 0.825);
	assert.equal(dbToFader(10), 1);
	assert.equal(dbToFader(-144), 0);
});

test("normalizeConfig: 不正値の補正と既定値補完", () => {
	const c = normalizeConfig({
		wing: {address: " 10.0.0.5 ", oscPort: "abc"},
		rows: [
			{id: "x", kind: "bus", index: 99, label: "A"},
			{id: "x", kind: "ch", index: 1},
			{kind: "main", index: 2},
		],
	});
	assert.equal(c.wing.address, "10.0.0.5");
	assert.equal(c.wing.oscPort, 2223);
	assert.equal(c.rows.length, 2, "ch は出力先にできないので捨てる");
	assert.equal(c.rows[0]!.index, 16, "bus は 16 まで");
	assert.notEqual(c.rows[1]!.id, "x");
	assert.deepEqual(c.columns, createDefaultConfig().columns);
});
