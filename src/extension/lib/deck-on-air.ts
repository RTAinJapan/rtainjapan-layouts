/**
 * A 卓 / B 卓の音が配信に乗っているかの判定 (deck-on-air.ts から使う)。
 * 通信から切り離して、受け取った値だけで決まるようにしてある。
 */

export type DeckKey = "A" | "B";
export const DECK_KEYS: DeckKey[] = ["A", "B"];

export type DeckState = "on" | "off" | "unknown";

// シーン切替の設定と同じ書き方のストリップ (`ch/37` `bus/5` `dca/1`)
const TARGET_RE = /^(ch|aux|bus|main|mtx|dca)\/([1-9][0-9]?)$/;

export const parseTarget = (
	target: string | null | undefined,
): {type: string; index: number} | null => {
	const m = TARGET_RE.exec(target?.trim() ?? "");
	return m?.[1] && m[2] ? {type: m[1], index: Number(m[2])} : null;
};

/**
 * 判定のために読む OSC アドレス。
 * - `$mute` / `$fdr` は DCA やミュートグループを反映した実効値 (読み取り専用)
 * - DCA 自身は `$mute` / `$fdr` に答えないので `mute` / `fdr` を読む
 * - それ以外も念のため `mute` / `fdr` を読み、`$` 付きに応答がないときに使う
 */
export const addressesOf = (target: string): string[] => {
	const ref = parseTarget(target);
	if (!ref) return [];
	const base = `/${ref.type}/${ref.index}`;
	const plain = [`${base}/mute`, `${base}/fdr`];
	return ref.type === "dca"
		? plain
		: [`${base}/$mute`, `${base}/$fdr`, ...plain];
};

// OSC アドレス → 最後に受け取った値と時刻
export type Received = ReadonlyMap<string, {value: number; at: number}>;

export type DeckJudgement = {
	state: DeckState;
	reason: string;
	target: string;
	fdrDb: number | null;
	mute: number | null;
};

/**
 * 卓 1 つ分の判定。
 * on  = ミュートが解除され、フェーダーが thresholdDb より上
 * off = それ以外 (どちらも読めている)
 * unknown = WING の IP やストリップが未設定、または staleMs 以内に値が届いていない
 *
 * 「本当は乗っているのに off と出す」のがいちばん危ないので、
 * 読めていない値があるときは off ではなく unknown にする。
 */
export const judgeDeck = ({
	address,
	target,
	received,
	now,
	thresholdDb,
	staleMs,
}: {
	address: string;
	target: string;
	received: Received;
	now: number;
	thresholdDb: number;
	staleMs: number;
}): DeckJudgement => {
	const t = target.trim();
	const result = (
		state: DeckState,
		reason: string,
		fdrDb: number | null = null,
		mute: number | null = null,
	): DeckJudgement => ({state, reason, target: t, fdrDb, mute});

	if (!address.trim()) return result("unknown", "WING の IP が未設定");
	const ref = parseTarget(t);
	if (!ref) {
		return result(
			"unknown",
			t ? `ストリップ ${t} を解釈できない` : "ストリップが未設定",
		);
	}

	const base = `/${ref.type}/${ref.index}`;
	const fresh = (addr: string) => {
		const r = received.get(addr);
		return r && now - r.at <= staleMs ? r.value : null;
	};
	// `$` 付き (実効値) を優先し、なければ `$` なしを使う
	const pick = (name: "mute" | "fdr") =>
		(ref.type === "dca" ? null : fresh(`${base}/$${name}`)) ??
		fresh(`${base}/${name}`);
	const mute = pick("mute");
	const fdrDb = pick("fdr");

	if (mute === null || fdrDb === null) {
		return result("unknown", "WING から応答がない", fdrDb, mute);
	}
	const on = mute === 0 && fdrDb > thresholdDb;
	return result(on ? "on" : "off", "", fdrDb, mute);
};
