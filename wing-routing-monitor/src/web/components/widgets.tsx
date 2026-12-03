import {memo, useRef} from "react";
import {dbToFader, formatDb, isEffectivelyMuted} from "../../shared/routing";
import type {StripState} from "../../shared/types";
import {getMeter, meterColor, meterPos, usePainter} from "../meters";

/** WING の色番号 1..12 の近似色 */
const WING_COLORS = [
	"#6b7f99",
	"#3d6fd6",
	"#2fa9d6",
	"#2bb59a",
	"#3fb950",
	"#9fc93a",
	"#e3c53a",
	"#e8913a",
	"#e5534b",
	"#e0559b",
	"#a371f7",
	"#8b949e",
];

export const wingColor = (n: number | null | undefined): string =>
	n && n >= 1 && n <= 12 ? WING_COLORS[n - 1]! : "#4b5563";

/**
 * 縦メーター。薄い棒 = 入力 (プリ)、濃い棒 = 出力 (ポストフェーダー)。
 * 横の細いトラックにフェーダー位置を表示する。
 */
export const VMeter = memo(function VMeter({
	meterKey,
	faderDb,
	height = 64,
}: {
	meterKey: string;
	faderDb: number | null;
	height?: number;
}) {
	const inRef = useRef<HTMLDivElement>(null);
	const outRef = useRef<HTMLDivElement>(null);
	const last = useRef({i: -1, o: -1, c: ""});
	usePainter(() => {
		const m = getMeter(meterKey);
		const iPos = m ? meterPos(Math.max(m[0], m[1])) : 0;
		const oDb = m ? Math.max(m[2], m[3]) : -128;
		const oPos = meterPos(oDb);
		const c = meterColor(oDb);
		const l = last.current;
		if (inRef.current && Math.abs(l.i - iPos) > 0.003) {
			inRef.current.style.transform = `scaleY(${iPos})`;
			l.i = iPos;
		}
		if (outRef.current && Math.abs(l.o - oPos) > 0.003) {
			outRef.current.style.transform = `scaleY(${oPos})`;
			l.o = oPos;
		}
		if (outRef.current && l.c !== c) {
			outRef.current.style.background = c;
			l.c = c;
		}
	});
	return (
		<div className='vmeter' style={{height}}>
			<div className='vmeter-track' title='入力 (プリ)'>
				<div ref={inRef} className='vmeter-bar vmeter-in' />
			</div>
			<div className='vmeter-track' title='出力 (ポストフェーダー)'>
				<div ref={outRef} className='vmeter-bar vmeter-out' />
			</div>
			<div className='fader-track' title={`フェーダー ${formatDb(faderDb)} dB`}>
				<div
					className='fader-cap'
					style={{bottom: `calc(${dbToFader(faderDb) * 100}% - 3px)`}}
				/>
				<div
					className='fader-unity'
					style={{bottom: `${dbToFader(0) * 100}%`}}
				/>
			</div>
		</div>
	);
});

/** 横メーター (出力先の行見出し用)。出力 (ポストフェーダー) を表示 */
export const HMeter = memo(function HMeter({meterKey}: {meterKey: string}) {
	const ref = useRef<HTMLDivElement>(null);
	const inRef = useRef<HTMLDivElement>(null);
	const last = useRef({o: -1, i: -1, c: ""});
	usePainter(() => {
		const m = getMeter(meterKey);
		const oDb = m ? Math.max(m[2], m[3]) : -128;
		const oPos = meterPos(oDb);
		const iPos = m ? meterPos(Math.max(m[0], m[1])) : 0;
		const c = meterColor(oDb);
		const l = last.current;
		if (ref.current && Math.abs(l.o - oPos) > 0.003) {
			ref.current.style.transform = `scaleX(${oPos})`;
			l.o = oPos;
		}
		if (ref.current && l.c !== c) {
			ref.current.style.background = c;
			l.c = c;
		}
		if (inRef.current && Math.abs(l.i - iPos) > 0.003) {
			inRef.current.style.transform = `scaleX(${iPos})`;
			l.i = iPos;
		}
	});
	return (
		<div
			className='hmeter'
			title='薄い棒 = バス入力 / 濃い棒 = 出力 (ポストフェーダー)'
		>
			<div ref={inRef} className='hmeter-bar hmeter-in' />
			<div ref={ref} className='hmeter-bar hmeter-out' />
		</div>
	);
});

/** ミュート表示。自分のミュートとミュートグループ / DCA 由来を区別する */
export const MuteBadge = ({strip}: {strip: StripState | undefined}) => {
	if (!strip) return null;
	if (!isEffectivelyMuted(strip)) return null;
	const own = strip.mute === true;
	return (
		<span
			className='badge badge-mute'
			title={own ? "ミュート中" : "ミュートグループ / DCA によりミュート中"}
		>
			{own ? "MUTE" : "MUTE(G)"}
		</span>
	);
};

export const faderText = (s: StripState | undefined): string => {
	if (!s) return "?";
	const eff = s.effFader ?? s.fader;
	return formatDb(eff);
};
