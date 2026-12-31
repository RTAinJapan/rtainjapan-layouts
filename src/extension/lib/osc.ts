// WING とやりとりする OSC メッセージの組み立てと解釈。
// WING は OSC bundle を使わないので、単一メッセージだけを扱う。

export type OscMessage = {addr: string; args: Array<number | string>};

const oscString = (str: string): Buffer => {
	const buf = Buffer.from(str + "\0");
	const pad = (4 - (buf.length % 4)) % 4;
	return Buffer.concat([buf, Buffer.alloc(pad)]);
};

// 値の読み取り (引数なし、タグは "," のみ)
export const oscRead = (addr: string): Buffer =>
	Buffer.concat([oscString(addr), oscString(",")]);

// float 1 個を書き込む。WING は float を実値として受け取る
// (フェーダーなら dB。例: `/ch/2/fdr ,f -3.0` で -3 dB)。
export const oscWriteFloat = (addr: string, value: number): Buffer => {
	const arg = Buffer.alloc(4);
	arg.writeFloatBE(value);
	return Buffer.concat([oscString(addr), oscString(",f"), arg]);
};

// int 1 個を書き込む (ON/OFF など)
export const oscWriteInt = (addr: string, value: number): Buffer => {
	const arg = Buffer.alloc(4);
	arg.writeInt32BE(value);
	return Buffer.concat([oscString(addr), oscString(",i"), arg]);
};

export const parseOsc = (msg: Buffer): OscMessage | null => {
	if (msg.length < 4 || msg[0] !== 0x2f /* '/' */) return null;
	let i = 0;
	while (i < msg.length && msg[i] !== 0) i++;
	const addr = msg.toString("ascii", 0, i);
	i = (i + 4) & ~3;
	if (i >= msg.length || msg[i] !== 0x2c /* ',' */) return {addr, args: []};
	const tagStart = i;
	while (i < msg.length && msg[i] !== 0) i++;
	const tags = msg.toString("ascii", tagStart, i);
	i = (i + 4) & ~3;

	const args: Array<number | string> = [];
	for (let t = 1; t < tags.length; t++) {
		const tag = tags[t];
		if (tag === "f") {
			if (i + 4 > msg.length) break;
			args.push(msg.readFloatBE(i));
			i += 4;
		} else if (tag === "i") {
			if (i + 4 > msg.length) break;
			args.push(msg.readInt32BE(i));
			i += 4;
		} else if (tag === "s") {
			let j = i;
			while (j < msg.length && msg[j] !== 0) j++;
			args.push(msg.toString("ascii", i, j));
			i = (j + 4) & ~3;
		} else {
			break; // 未対応タグが来たら以降は読めない
		}
	}
	return {addr, args};
};

// WING は OSC 値を [文字列, 正規化float, 実値] の 3 引数で返す。
// 比較に使うのは実値 (dB / 0|1) なので、最後の数値引数を採用する。
export const oscActual = (m: OscMessage): number | undefined => {
	for (let i = m.args.length - 1; i >= 0; i--) {
		const a = m.args[i];
		if (typeof a === "number") return a;
	}
	return undefined;
};
