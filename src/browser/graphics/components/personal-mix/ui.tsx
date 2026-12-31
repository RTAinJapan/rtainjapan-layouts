import styled from "@emotion/styled";
import {palette} from "./palette";

export const Header = styled.header({
	display: "flex",
	alignItems: "center",
	gap: 20,
	padding: "12px 20px",
});

export const Button = styled.button({
	font: "inherit",
	color: "inherit",
	background: palette.navy,
	border: `2px solid ${palette.frame}`,
	borderRadius: 6,
	minHeight: 48,
	padding: "8px 16px",
	cursor: "pointer",
	touchAction: "manipulation",
	"&:disabled": {opacity: 0.4, cursor: "default"},
	"&:focus-visible": {outline: `2px solid ${palette.accent}`, outlineOffset: 3},
});

export const Ellipsis = styled.div({
	overflow: "hidden",
	textOverflow: "ellipsis",
	whiteSpace: "nowrap",
	lineHeight: 1.4,
});
