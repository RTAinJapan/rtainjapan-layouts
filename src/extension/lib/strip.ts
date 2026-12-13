/**
 * 走者・解説に割り当てる WING のストリップ (`ch/25` `aux/1`)。
 * audio-assignment / audio-config の卓プリセット / audio-channel-names はこの文字列で持つ。
 * OSC のアドレス (`/ch/25/$fdr`) にそのまま使える。
 */

export type StripType = "ch" | "aux";

export type StripRef = {type: StripType; index: number};

// 割り当てに使えるストリップの数 (どちらも 1 始まり)
export const STRIP_COUNTS: Record<StripType, number> = {ch: 40, aux: 8};

// メーター要求のコレクションで、種類を表すトークン (WING Remote Protocols Table 4)
export const METER_TYPE: Record<StripType, number> = {ch: 0xa0, aux: 0xa1};

// 一覧やメーター要求に並べる順番
export const STRIP_TYPES: StripType[] = ["ch", "aux"];

/** `ch/25` のような文字列を解釈する。形が違うもの・範囲外は null */
export const parseStrip = (id: string | null | undefined): StripRef | null => {
	const m = /^(ch|aux)\/(\d+)$/.exec(id ?? "");
	if (!m) return null;
	const type = m[1] === "aux" ? "aux" : "ch";
	const index = Number(m[2]);
	if (!(index >= 1 && index <= STRIP_COUNTS[type])) return null;
	return {type, index};
};

export const stripId = ({type, index}: StripRef) => `${type}/${index}`;

/** 種類の順 (ch → aux)、番号の順に並べる */
export const compareStrips = (a: StripRef, b: StripRef) =>
	STRIP_TYPES.indexOf(a.type) - STRIP_TYPES.indexOf(b.type) ||
	a.index - b.index;
