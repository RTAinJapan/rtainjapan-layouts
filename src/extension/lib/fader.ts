// WING のフェーダー位置 (0..1) と dB の対応、およびフェードのカーブ。
//
// フェードは dB ではなくフェーダー位置で補間する。位置は卓のフェーダーを
// 手で動かしたときの物理的な位置に相当するので、位置を一定の速さで動かすと
// 人が一定の速さでフェーダーを上げ下げしたのと同じ聞こえ方になる。

export const FADER_MIN_DB = -144; // 最下 (-oo)
export const FADER_MAX_DB = 10;

// WING のフェーダー カーブ。仕様書の例 (-3 dB = 0.675, 0 dB = 0.75, +4 dB = 0.85)
// と実機の読み取り値 (-0.546875 dB = 0.7363) に一致する区分線形。
//   位置 0.5    .. 1      : -10 .. +10 dB
//   位置 0.25   .. 0.5    : -30 .. -10 dB
//   位置 0.0625 .. 0.25   : -60 .. -30 dB
//   位置 0      .. 0.0625 : -90 .. -60 dB (位置 0 だけは -oo)
export const dbToPosition = (db: number): number => {
	if (db <= -90) return 0;
	if (db < -60) return (db + 90) / 480;
	if (db < -30) return (db + 70) / 160;
	if (db < -10) return (db + 50) / 80;
	return Math.min(1, (db + 30) / 40);
};

export const positionToDb = (position: number): number => {
	if (position <= 0) return FADER_MIN_DB;
	if (position < 0.0625) return position * 480 - 90;
	if (position < 0.25) return position * 160 - 70;
	if (position < 0.5) return position * 80 - 50;
	return Math.min(FADER_MAX_DB, position * 40 - 30);
};

// 経過 (0..1) → 動きの進み具合 (0..1)。上げるときも下げるときも
// 「開始位置から目標位置までのうち、どこまで進んだか」を返す。
export const fadeCurves = {
	// 一定の速さ
	linear: (t: number) => t,
	// ゆっくり動き出す
	easeIn: (t: number) => t * t,
	// ゆっくり止まる
	easeOut: (t: number) => 1 - (1 - t) * (1 - t),
	// ゆっくり動き出して、ゆっくり止まる
	easeInOut: (t: number) => t * t * (3 - 2 * t),
} satisfies Record<string, (t: number) => number>;

export type FadeCurve = keyof typeof fadeCurves;
