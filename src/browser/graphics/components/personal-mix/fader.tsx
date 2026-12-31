import styled from "@emotion/styled";
import {
	type KeyboardEvent,
	type PointerEvent,
	useEffect,
	useRef,
	useState,
} from "react";
import {
	FADER_MIN_DB,
	dbToPosition,
	positionToDb,
} from "../../../../extension/lib/fader";
import {palette} from "./palette";

const THUMB_HEIGHT = 56;
// 動かしている間に値を送る間隔
const SEND_INTERVAL_MS = 40;
// 指を離したあと、卓の値が届くまで手元の値を出しておく時間
const SETTLE_MS = 600;
const KEY_STEP = 0.02;
const TICKS_DB = [10, 0, -10, -20, -30, -60];

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

export const formatDb = (db: number) => {
	if (db <= -90) return "−∞";
	const rounded = Math.round(db * 10) / 10;
	const sign = rounded > 0 ? "+" : rounded < 0 ? "−" : "";
	return `${sign}${Math.abs(rounded).toFixed(1)}`;
};

const Root = styled.div({
	flex: 1,
	minHeight: 0,
	width: "100%",
	display: "flex",
	flexDirection: "column",
	alignItems: "center",
	gap: 12,
});

const Value = styled.div({
	fontSize: 22,
	fontWeight: 600,
	fontVariantNumeric: "tabular-nums",
	lineHeight: 1,
});

// 指で触れる範囲。レールより広く取る
const TouchArea = styled.div({
	position: "relative",
	flex: 1,
	minHeight: 0,
	width: "100%",
	maxWidth: 120,
	// ブラウザのスクロールや拡大に指の動きを取られないようにする
	touchAction: "none",
	cursor: "grab",
	outlineOffset: 4,
	"&[aria-disabled=true]": {cursor: "default"},
});

// つまみの中心が動く範囲
const Travel = styled.div({
	position: "absolute",
	top: THUMB_HEIGHT / 2,
	bottom: THUMB_HEIGHT / 2,
	left: 0,
	right: 0,
});

const Rail = styled.div({
	position: "absolute",
	top: -8,
	bottom: -8,
	left: "50%",
	width: 12,
	marginLeft: -6,
	borderRadius: 6,
	background: palette.rail,
	overflow: "hidden",
});

const Tick = styled.div({
	position: "absolute",
	left: "50%",
	width: 52,
	marginLeft: -26,
	height: 1,
	background: palette.tick,
});

const Thumb = styled.div({
	position: "absolute",
	left: "50%",
	width: 60,
	marginLeft: -30,
	height: THUMB_HEIGHT,
	marginBottom: -THUMB_HEIGHT / 2,
	borderRadius: 10,
	background: palette.thumb,
	boxShadow: "0 3px 8px rgba(0, 0, 0, 0.5)",
	display: "grid",
	alignItems: "center",
	"&::after": {content: '""', height: 4, background: "currentColor"},
});

/**
 * 縦のフェーダー。触れた場所へは飛ばず、触れたところから動かした分だけ動く。
 * プレイ中に見ずに触っても、音量が急に変わらないようにするため。
 */
export const Fader = ({
	label,
	db,
	color,
	dimmed,
	disabled,
	onChange,
}: {
	label: string;
	// 卓の値。まだ分からなければ null
	db: number | null;
	color: string;
	dimmed: boolean;
	disabled: boolean;
	onChange: (db: number) => void;
}) => {
	const travelRef = useRef<HTMLDivElement>(null);
	const [local, setLocal] = useState<number | null>(null);
	const dragRef = useRef<{
		pointerId: number;
		startY: number;
		startPosition: number;
	} | null>(null);
	const settleTimer = useRef<number>(undefined);
	const sendTimer = useRef<number>(undefined);
	const pending = useRef<number | null>(null);
	const lastSentAt = useRef(0);

	const locked = disabled || db === null;
	const position = local ?? (db === null ? 0 : dbToPosition(db));
	const shownDb = local === null ? (db ?? FADER_MIN_DB) : positionToDb(local);

	const flush = () => {
		window.clearTimeout(sendTimer.current);
		sendTimer.current = undefined;
		if (pending.current === null) return;
		lastSentAt.current = Date.now();
		onChange(Math.round(positionToDb(pending.current) * 10) / 10);
		pending.current = null;
	};

	const move = (next: number) => {
		window.clearTimeout(settleTimer.current);
		setLocal(next);
		pending.current = next;
		const wait = lastSentAt.current + SEND_INTERVAL_MS - Date.now();
		if (wait <= 0) flush();
		else
			sendTimer.current ??= window.setTimeout(() => flushRef.current(), wait);
	};
	// 待っている間に再描画されても、最新の onChange で送る
	const flushRef = useRef(flush);
	useEffect(() => {
		flushRef.current = flush;
	});

	const settle = () => {
		flush();
		window.clearTimeout(settleTimer.current);
		settleTimer.current = window.setTimeout(() => setLocal(null), SETTLE_MS);
	};

	// 操作の途中で操作できなくなったら (切断など)、送らずにやめる
	useEffect(() => {
		if (!locked) return;
		dragRef.current = null;
		pending.current = null;
		setLocal(null);
	}, [locked]);

	useEffect(
		() => () => {
			window.clearTimeout(settleTimer.current);
			window.clearTimeout(sendTimer.current);
		},
		[],
	);

	const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
		if (locked || dragRef.current) return;
		e.currentTarget.setPointerCapture(e.pointerId);
		window.clearTimeout(settleTimer.current);
		dragRef.current = {
			pointerId: e.pointerId,
			startY: e.clientY,
			startPosition: position,
		};
		setLocal(position);
	};
	const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
		const drag = dragRef.current;
		const height = travelRef.current?.clientHeight;
		if (!drag || drag.pointerId !== e.pointerId || !height) return;
		const next = clamp01(
			drag.startPosition + (drag.startY - e.clientY) / height,
		);
		if (next !== local) move(next);
	};
	const onPointerEnd = (e: PointerEvent<HTMLDivElement>) => {
		if (dragRef.current?.pointerId !== e.pointerId) return;
		dragRef.current = null;
		settle();
	};
	const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
		const step = {ArrowUp: KEY_STEP, ArrowDown: -KEY_STEP}[e.key];
		if (locked || step === undefined) return;
		e.preventDefault();
		move(clamp01(position + step));
		settle();
	};

	return (
		<Root style={{opacity: locked ? 0.35 : dimmed ? 0.5 : 1}}>
			<Value>{db === null ? "—" : formatDb(shownDb)}</Value>
			<TouchArea
				role='slider'
				tabIndex={locked ? -1 : 0}
				aria-label={label}
				aria-orientation='vertical'
				aria-valuemin={0}
				aria-valuemax={100}
				aria-valuenow={Math.round(position * 100)}
				aria-valuetext={`${formatDb(shownDb)} dB`}
				aria-disabled={locked}
				onPointerDown={onPointerDown}
				onPointerMove={onPointerMove}
				onPointerUp={onPointerEnd}
				onPointerCancel={onPointerEnd}
				onKeyDown={onKeyDown}
			>
				<Travel ref={travelRef}>
					{TICKS_DB.map((tick) => (
						<Tick
							key={tick}
							style={{
								bottom: `${dbToPosition(tick) * 100}%`,
								// 0 dB は目印になるので目立たせる
								...(tick === 0
									? {height: 3, marginBottom: -1, background: palette.zero}
									: {}),
							}}
						/>
					))}
					<Rail>
						<div
							style={{
								position: "absolute",
								bottom: 0,
								width: "100%",
								height: `${position * 100}%`,
								background: color,
							}}
						/>
					</Rail>
					<Thumb style={{bottom: `${position * 100}%`, color}} />
				</Travel>
			</TouchArea>
		</Root>
	);
};
