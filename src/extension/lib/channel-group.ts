/**
 * WING のチャンネルの種類を、卓に表示されている名前の先頭で見分ける。
 * HS A1 / MIC A5 / REMOTE MIC A1 / GAME A1 / REMOTE A1 のような名前を想定する。
 */

export type ChannelKind = "mic" | "game";

type ChannelGroup = {
	kind: ChannelKind;
	label: string;
	test: RegExp;
	// ヘッドセットのマイクか。ヘッドセットの人だけがヘッドホンで音を聞ける
	headset?: boolean;
};

export const CHANNEL_GROUPS: ChannelGroup[] = [
	{
		kind: "mic",
		label: "リモートのマイク",
		test: /^REMOTE[\s_-]*MIC(?![a-z])/i,
	},
	{
		kind: "mic",
		label: "ヘッドセット",
		test: /^HS(?![a-z])/i,
		headset: true,
	},
	{kind: "mic", label: "手持ちマイク", test: /^MIC(?![a-z])/i},
	{kind: "game", label: "ゲーム音", test: /^GAME(?![a-z])/i},
	{kind: "game", label: "リモートのゲーム音", test: /^REMOTE(?![a-z])/i},
];

/** 名前からチャンネルの種類を決める。見分けられなければ null */
export const groupOfChannel = (name: string) =>
	CHANNEL_GROUPS.find((g) => g.test.test(name)) ?? null;
