/**
 * WING の OSC ノードダンプ (`/ch/1 ,s *` の応答文字列) をフラットな map に展開する。
 *
 * 例 (WING Remote Protocols p.22-23 より抜粋):
 *   in.set.srcauto=0,altsrc=0,.conn.grp=LCL,in=1,..flt.lc=0,...,
 *   .main.1.on=1,lvl=0.0,pre=0,.2.on=0,lvl=0.0,pre=0,..send.1.on=0,lvl=-oo,...
 *
 * 規則:
 *   - "," 区切りのトークン列。各トークンは `[.…]path.to.key=value`
 *   - 先頭の "." 1 個につき、現在のコンテナ階層を 1 段上がる
 *   - `a.b.c=v` は 現在のコンテナ + a/b/c に v を設定し、以降のコンテナを 現在 + a/b とする
 *   - 値は 'quoted' の場合がある (例: ratio='1:3')
 *
 * 結果のキーは "/" 区切り (例: "send/1/on", "main/2/lvl")。
 */
export const parseNodeDump = (dump: string): Record<string, string> => {
	const out: Record<string, string> = {};
	let container: string[] = [];
	let i = 0;
	const n = dump.length;

	while (i < n) {
		// --- キー部 (= まで) ---
		let ups = 0;
		while (i < n && dump[i] === ".") {
			ups++;
			i++;
		}
		const keyStart = i;
		while (i < n && dump[i] !== "=" && dump[i] !== ",") i++;
		const keyPath = dump.slice(keyStart, i);
		if (i >= n || dump[i] === ",") {
			// 値の無いトークン (末尾の空要素など) は無視
			i++;
			continue;
		}
		i++; // '='

		// --- 値部 ---
		let value = "";
		if (dump[i] === "'" || dump[i] === '"') {
			const q = dump[i];
			i++;
			const vStart = i;
			while (i < n && dump[i] !== q) i++;
			value = dump.slice(vStart, i);
			i++; // 閉じクォート
			while (i < n && dump[i] !== ",") i++;
		} else {
			const vStart = i;
			while (i < n && dump[i] !== ",") i++;
			value = dump.slice(vStart, i);
		}
		i++; // ','

		if (ups > 0)
			container = container.slice(0, Math.max(0, container.length - ups));
		const segs = keyPath.split(".").filter((s) => s.length > 0);
		if (segs.length === 0) continue;
		const full = [...container, ...segs];
		out[full.join("/")] = value;
		container = full.slice(0, -1);
	}
	return out;
};
