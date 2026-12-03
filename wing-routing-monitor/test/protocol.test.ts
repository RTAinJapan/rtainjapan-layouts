import {test} from "node:test";
import assert from "node:assert/strict";
import {parseNodeDump} from "../src/wing/node-dump";
import {decodeOsc, encodeOsc, oscValueString} from "../src/wing/osc";
import {
	buildDeclarePort,
	buildMeterRenew,
	buildMeterRequest,
	frame,
	parseMeterPacket,
} from "../src/wing/native";

// WING Remote Protocols V3.0.5-1 p.22-23 の `/ch/1 ,s *` 応答 (改行を除去したもの) から抜粋
const DOC_DUMP =
	"in.set.srcauto=0,altsrc=0,inv=0,trim=0.0,bal=0.0,dlymode=M,dly=0.1,dlyon=0,.conn.grp=LCL,in=1,altgrp=OFF,altin=1,..flt.lc=0,lcf=100.2,lcs=24,hc=0,hcf=10k02,hcs=12,tf=0,mdl=TILT,tilt=0.00,.clink=1,col=1,name=,icon=0,led=1,mute=0,fdr=-oo,pan=0,wid=100,solosafe=0,mon=A,proc=GEDI,ptap=5,peq.on=0,1g=0.0,1f=100,1q=1.00,.gate.on=0,mdl=GATE,thr=-40.0,range=40.0,att=10,hld=10,rel=199,acc=0,ratio='1:3',.gatesc.type=OFF,f=1k0,q=2.00,src=SELF,tap=IN,.preins.on=0,ins=NONE,.main.1.on=1,lvl=0.0,pre=0,.2.on=0,lvl=0.0,pre=0,.3.on=0,lvl=0.0,pre=0,.4.on=0,lvl=0.0,pre=0,..send.1.on=0,lvl=-oo,pon=0,mode=PRE,plink=0,pan=0,.2.on=0,lvl=-oo,pon=0,mode=PRE,plink=0,pan=0,.9.on=0,lvl=-oo,pon=0,mode=GRP,plink=1,pan=0,.16.on=0,lvl=-oo,pon=0,mode=POST,plink=1,pan=0,.MX1.on=0,lvl=-oo,pon=0,mode=PRE,plink=0,pan=0,.MX8.on=0,lvl=-oo,pon=0,mode=PRE,plink=0,pan=0,..tapwid=100,postins.on=0,mode=FX,ins=NONE,w=0.0,.tags=,";

test("parseNodeDump: 仕様書のダンプ例を展開できる", () => {
	const p = parseNodeDump(DOC_DUMP);
	assert.equal(p["in/set/srcauto"], "0");
	assert.equal(p["in/set/dlyon"], "0");
	assert.equal(p["in/conn/grp"], "LCL");
	assert.equal(p["in/conn/altin"], "1");
	assert.equal(p["flt/hcf"], "10k02");
	assert.equal(p["col"], "1");
	assert.equal(p["name"], "");
	assert.equal(p["mute"], "0");
	assert.equal(p["fdr"], "-oo");
	assert.equal(p["peq/1q"], "1.00");
	assert.equal(p["gate/ratio"], "1:3");
	assert.equal(p["main/1/on"], "1");
	assert.equal(p["main/2/on"], "0");
	assert.equal(p["main/4/pre"], "0");
	assert.equal(p["send/1/mode"], "PRE");
	assert.equal(p["send/9/mode"], "GRP");
	assert.equal(p["send/16/mode"], "POST");
	assert.equal(p["send/MX8/lvl"], "-oo");
	assert.equal(p["tapwid"], "100");
	assert.equal(p["postins/mode"], "FX");
	assert.equal(p["tags"], "");
});

test("parseNodeDump: クォートされた値にカンマを含められる", () => {
	const p = parseNodeDump("name='A,B',col=3");
	assert.equal(p["name"], "A,B");
	assert.equal(p["col"], "3");
});

test("OSC encode/decode 往復", () => {
	const buf = encodeOsc("/ch/1", [{type: "s", value: "*"}]);
	assert.equal(buf.length % 4, 0);
	// "/ch/1\0\0\0" ",s\0\0" "*\0\0\0"
	assert.equal(
		buf.toString("hex"),
		"2f63682f31000000" + "2c730000" + "2a000000",
	);
	const m = decodeOsc(buf);
	assert.deepEqual(m, {address: "/ch/1", types: "s", args: ["*"]});
});

test("OSC: 仕様書の ,sff 応答から実値を取り出せる", () => {
	// W->, 32 B: /ch/1/fdr~~~,sff~~~~-oo~[0.0000][-144.0000]
	const buf = Buffer.from(
		"2f63682f312f6664720000002c736666000000002d6f6f0000000000c3100000",
		"hex",
	);
	const m = decodeOsc(buf)!;
	assert.equal(m.address, "/ch/1/fdr");
	assert.equal(oscValueString(m), "-144");
	// W->, 32 B: /ch/1/mute~~,sfi~~~~1~~~[1.0000][     1]
	const mute = decodeOsc(
		Buffer.from(
			"2f63682f312f6d75746500002c73666900000000310000003f80000000000001",
			"hex",
		),
	)!;
	assert.equal(oscValueString(mute), "1");
});

test("native: 仕様書のメーター要求シーケンスと一致する", () => {
	// →W 7 B: dfd3d33737   (port 14135)
	assert.equal(buildDeclarePort(14135).toString("hex"), "dfd3d33737");
	// →W 13 B: dfd3d400000002dca001de  (id 2, channel 2)
	assert.equal(
		buildMeterRequest(2, [{kind: "ch", index: 2}]).toString("hex"),
		"dfd3d400000002dca001de",
	);
	// →W 9 B: dfd3d400000002
	assert.equal(buildMeterRenew(2).toString("hex"), "dfd3d400000002");
	// 仕様書の例: 0xdc 0xa0 0x00 0x01 0x08 0xa6 ... → 種別ごとにまとめる
	assert.equal(
		buildMeterRequest(1, [
			{kind: "ch", index: 1},
			{kind: "ch", index: 2},
			{kind: "bus", index: 3},
			{kind: "main", index: 1},
		])
			.subarray(7)
			.toString("hex"),
		"dca00001a202a300de",
	);
});

test("native: 0xdf + チャンネルIDに紛らわしいバイトはエスケープされる", () => {
	assert.equal(
		frame(3, Buffer.from([0xdf, 0xd1])).toString("hex"),
		"dfd3dfded1",
	);
	assert.equal(
		frame(3, Buffer.from([0x01, 0xdf])).toString("hex"),
		"dfd301dfde",
	);
	assert.equal(frame(3, Buffer.from([0xdf, 0x10])).toString("hex"), "dfd3df10");
});

test("native: メーターパケットを要求順に読む", () => {
	const targets = [
		{kind: "ch" as const, index: 1},
		{kind: "bus" as const, index: 2},
	];
	const buf = Buffer.alloc(4 + 2 * 16);
	buf.writeUInt32BE(0x1234, 0);
	buf.writeInt16BE(-20 * 256, 4); // ch1 inL
	buf.writeInt16BE(-21 * 256, 6); // ch1 inR
	buf.writeInt16BE(-30 * 256, 8); // ch1 outL
	buf.writeInt16BE(-31 * 256, 10); // ch1 outR
	buf.writeInt16BE(-6 * 256, 4 + 16 + 4); // bus2 outL
	const r = parseMeterPacket(buf, 0x1234, targets)!;
	assert.deepEqual(r[0]![1], [-20, -21, -30, -31]);
	assert.equal(r[1]![1][2], -6);
	assert.equal(parseMeterPacket(buf, 0x9999, targets), null);
});
