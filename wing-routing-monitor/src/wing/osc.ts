/**
 * 最小限の OSC エンコード / デコード。WING は bundle を使わないので単一メッセージのみ対応。
 */

export type OscArg = number | string;
export type OscMessage = {address: string; types: string; args: OscArg[]};

const pad4 = (n: number) => (n + 3) & ~3;

const encodeString = (s: string): Buffer => {
	const raw = Buffer.from(s, "utf8");
	const out = Buffer.alloc(pad4(raw.length + 1));
	raw.copy(out);
	return out;
};

export type OscOutArg =
	| {type: "s"; value: string}
	| {type: "i"; value: number}
	| {type: "f"; value: number};

export const encodeOsc = (address: string, args: OscOutArg[] = []): Buffer => {
	const parts: Buffer[] = [
		encodeString(address),
		encodeString("," + args.map((a) => a.type).join("")),
	];
	for (const a of args) {
		if (a.type === "s") {
			parts.push(encodeString(a.value));
		} else {
			const b = Buffer.alloc(4);
			if (a.type === "i") b.writeInt32BE(a.value | 0);
			else b.writeFloatBE(a.value);
			parts.push(b);
		}
	}
	return Buffer.concat(parts);
};

const readString = (buf: Buffer, offset: number): [string, number] => {
	let end = offset;
	while (end < buf.length && buf[end] !== 0) end++;
	return [buf.toString("utf8", offset, end), pad4(end + 1)];
};

export const decodeOsc = (buf: Buffer): OscMessage | null => {
	if (buf.length < 4 || buf[0] !== 0x2f /* '/' */) return null;
	let [address, i] = readString(buf, 0);
	if (i >= buf.length || buf[i] !== 0x2c /* ',' */) {
		return {address, types: "", args: []};
	}
	let tags: string;
	[tags, i] = readString(buf, i);
	const types = tags.slice(1);
	const args: OscArg[] = [];
	for (const t of types) {
		if (t === "s") {
			let s: string;
			[s, i] = readString(buf, i);
			args.push(s);
		} else if (t === "i") {
			if (i + 4 > buf.length) break;
			args.push(buf.readInt32BE(i));
			i += 4;
		} else if (t === "f") {
			if (i + 4 > buf.length) break;
			args.push(buf.readFloatBE(i));
			i += 4;
		} else if (t === "b") {
			if (i + 4 > buf.length) break;
			const len = buf.readInt32BE(i);
			i = pad4(i + 4 + len);
		} else {
			break;
		}
	}
	return {address, types, args};
};

/**
 * WING の値応答から「実値」を文字列で取り出す。
 *   ,sff → [表示文字列, 正規化値, 実値(dB 等)] → 実値
 *   ,sfi → [表示文字列, 正規化値, 実値(int)]   → 実値
 *   ,s   → 文字列 (enum / 名前)
 *   ,f / ,i (イベント購読 /*S~ の形式) → その値
 */
export const oscValueString = (m: OscMessage): string | undefined => {
	if (m.args.length === 0) return undefined;
	if (m.args.length >= 3 && typeof m.args[2] === "number") {
		return String(m.args[2]);
	}
	const first = m.args[0];
	if (typeof first === "number") return String(first);
	return first;
};
