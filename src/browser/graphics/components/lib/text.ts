import {styled} from "@mui/material/styles";

// M PLUS 1p / Kiwi Maru に含まれない文字 (例: 霆, 匣, 鷗, 𠮷) は
// Noto Sans JP (Google Fonts) で描画し、OS 依存の代替フォントにならないようにする
const fallback = "'Noto Sans JP'";
const mplus = `'M PLUS 1p', ${fallback}, sans-serif`;
const kiwiMaru = `'Kiwi Maru', ${fallback}, serif`;

export const HeavyText = styled("div")({
	fontFamily: mplus,
	fontWeight: 900 /* heavy */,
	fontStyle: "normal",
	whiteSpace: "nowrap",
});
export const BoldText = styled("div")({
	fontFamily: mplus,
	fontWeight: 800 /* extra-bold */,
	fontStyle: "normal",
	whiteSpace: "nowrap",
});
export const ThinText = styled("div")({
	fontFamily: mplus,
	fontWeight: 500 /* medium */,
	fontStyle: "normal",
	whiteSpace: "nowrap",
});
export const LongText = styled("div")({
	fontFamily: mplus,
	fontWeight: 400 /* medium */,
	fontStyle: "normal",
	whiteSpace: "nowrap",
});
export const TimerText = styled("div")({
	fontFamily: "'Chivo', sans-serif",
	fontWeight: 700 /* bold */,
	fontStyle: "normal",
	whiteSpace: "nowrap",
});
export const CreditText = styled("div")({
	fontFamily: kiwiMaru,
	fontWeight: 300 /* medium */,
	fontStyle: "normal",
	whiteSpace: "nowrap",
});
export const CreditTitleText = styled("div")({
	fontFamily: kiwiMaru,
	fontWeight: 500 /* bold */,
	fontStyle: "normal",
	whiteSpace: "nowrap",
});
