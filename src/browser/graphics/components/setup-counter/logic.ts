// セットアップ背景動画に重ねるカウンターの計算ロジック。
//
// - 合計は「開始日時からの経過時間 / intervalSeconds」の概算値に従う。
// - セットアップシーンに出ている間は、動画内の目印を通過した瞬間にだけ加算する。
//   このとき概算値から tolerance 以上は離れないように、加算を見送る/まとめて足す。
// - 表示値は減らさない。
//
// 状態は共有せず各ウィンドウ内で完結させるため、複数ウィンドウで開いても多重加算は起きない。

import type {SetupCounter} from "../../../../nodecg/generated/setup-counter";

export type CounterConfig = Pick<
	SetupCounter,
	"startTime" | "endTime" | "intervalSeconds" | "tolerance"
>;

type VideoAsset = {sum: string; name: string; url: string};

const hasEnd = (config: CounterConfig) =>
	config.endTime > 0 && config.endTime > config.startTime;

/** 開始日時から求めた概算カウント (開始前は 0、終了後は終了時点の値で止まる) */
export const estimateCount = (now: number, config: CounterConfig) => {
	if (config.startTime <= 0 || config.intervalSeconds <= 0) {
		return 0;
	}
	const until = hasEnd(config) ? Math.min(now, config.endTime) : now;
	const elapsed = until - config.startTime;
	if (elapsed <= 0) {
		return 0;
	}
	return Math.floor(elapsed / (config.intervalSeconds * 1000));
};

/** 期間外 (未設定・開始前・終了後) は概算値より先に進めない */
const isCounting = (now: number, config: CounterConfig) =>
	config.startTime > 0 &&
	now >= config.startTime &&
	!(hasEnd(config) && now >= config.endTime);

/** シーンに出ていない間など、概算値に追従させるときの次の値 */
export const followEstimate = (
	current: number,
	now: number,
	config: CounterConfig,
) => Math.max(current, estimateCount(now, config));

/** 目印を 1 つ通過したときの次の値 */
export const advanceOnMarker = (
	current: number,
	now: number,
	config: CounterConfig,
) => {
	const estimate = estimateCount(now, config);
	const tolerance = Math.max(0, Math.floor(config.tolerance));
	const ahead = isCounting(now, config) ? tolerance : 0;
	const next = Math.min(
		Math.max(current + 1, estimate - tolerance),
		estimate + ahead,
	);
	return Math.max(current, next);
};

/**
 * 再生位置が prev から cur に進む間に通過した目印の数。
 * cur < prev ならループして先頭に戻ったものとみなす。
 */
export const countCrossedMarkers = (
	markers: readonly number[],
	prev: number,
	cur: number,
	duration: number,
	offsetSeconds: number,
) => {
	const wrapped = cur < prev;
	let count = 0;
	for (const marker of markers) {
		let m = marker + offsetSeconds;
		if (duration > 0 && Number.isFinite(duration)) {
			m = ((m % duration) + duration) % duration;
		}
		if (wrapped ? m > prev || m <= cur : m > prev && m <= cur) {
			count++;
		}
	}
	return count;
};

/** 再生する動画アセットを選ぶ (指定が無い/見つからない場合は先頭) */
export const pickVideo = <T extends VideoAsset>(
	assets: readonly T[] | null | undefined,
	activeSum: string | undefined,
): T | undefined => {
	if (!assets || assets.length === 0) {
		return undefined;
	}
	return assets.find((a) => a.sum === activeSum) ?? assets[0];
};

/** ゼロ埋め表示 */
export const formatCount = (value: number, digits: number) =>
	String(Math.max(0, Math.floor(value))).padStart(Math.max(1, digits), "0");
