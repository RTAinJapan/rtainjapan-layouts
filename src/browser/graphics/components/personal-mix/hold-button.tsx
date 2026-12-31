import styled from "@emotion/styled";
import {type ReactNode, useEffect, useRef, useState} from "react";
import {palette} from "./palette";
import {Button} from "./ui";

const HOLD_MS = 1000;

const Progress = styled.span({
	position: "absolute",
	inset: 0,
	background: palette.blue,
	transformOrigin: "left",
});

/** 押し続けたときだけ効くボタン。押している間、左から色が満ちる */
export const HoldButton = ({
	children,
	onHold,
}: {
	children: ReactNode;
	onHold: () => void;
}) => {
	const [holding, setHolding] = useState(false);
	const timer = useRef<number>(undefined);

	const cancel = () => {
		window.clearTimeout(timer.current);
		setHolding(false);
	};
	const start = () => {
		window.clearTimeout(timer.current);
		setHolding(true);
		timer.current = window.setTimeout(() => {
			setHolding(false);
			onHold();
		}, HOLD_MS);
	};
	useEffect(() => () => window.clearTimeout(timer.current), []);

	return (
		<Button
			style={{position: "relative", overflow: "hidden", touchAction: "none"}}
			onPointerDown={(e) => {
				if (e.isPrimary && e.button === 0) start();
			}}
			onPointerUp={cancel}
			onPointerCancel={cancel}
			onPointerLeave={cancel}
			onKeyDown={(e) => {
				if (!e.repeat && (e.key === "Enter" || e.key === " ")) start();
			}}
			onKeyUp={cancel}
			onBlur={cancel}
			// 長押しでブラウザのメニューを出さない
			onContextMenu={(e) => e.preventDefault()}
		>
			<Progress
				style={{
					transform: `scaleX(${holding ? 1 : 0})`,
					transition: holding ? `transform ${HOLD_MS}ms linear` : "none",
				}}
			/>
			<span style={{position: "relative"}}>{children}</span>
		</Button>
	);
};
