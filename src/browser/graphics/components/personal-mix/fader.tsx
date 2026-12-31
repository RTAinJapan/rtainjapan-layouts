import styled from "@emotion/styled";
import {
	Fragment,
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
const THUMB_WIDTH = 42;
// 動かしている間に値を送る間隔
const SEND_INTERVAL_MS = 40;
// 指を離したあと、卓の値が届くまで手元の値を出しておく時間
const SETTLE_MS = 600;
const KEY_STEP = 0.02;
// 目盛り。実際のミキサーの印字と同じく、マイナスの符号は付けない。
// 間隔は WING のフェーダーと同じで、0 dB の近くほど広い (dbToPosition)
const SCALE: Array<{db: number; label?: string; minor?: boolean}> = [
	{db: 10, label: "10"},
	{db: 5, label: "5"},
	{db: 0, label: "0"},
	{db: -5, label: "5"},
	{db: -10, label: "10"},
	{db: -15},
	{db: -20, label: "20"},
	{db: -25},
	{db: -30, label: "30"},
	// 画面が低いときは、詰まって読めなくなるので数字を出さない
	{db: -40, label: "40", minor: true},
	{db: -50, label: "50"},
	{db: -60, label: "60", minor: true},
	{db: FADER_MIN_DB, label: "∞"},
];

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
	fontSize: 20,
	fontWeight: 800,
	fontVariantNumeric: "tabular-nums",
	lineHeight: 1,
	whiteSpace: "nowrap",
	"& > small": {marginLeft: 3, fontSize: 12, fontWeight: 500},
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
	"&:focus-visible": {outline: `2px solid ${palette.accent}`, outlineOffset: 4},
	"&[aria-disabled=true]": {cursor: "default"},
});

// つまみの中心が動く範囲
const Travel = styled.div({
	position: "absolute",
	top: THUMB_HEIGHT / 2,
	bottom: THUMB_HEIGHT / 2,
	left: 0,
	right: 0,
	containerType: "size",
});

const Slot = styled.div({
	position: "absolute",
	top: -10,
	bottom: -10,
	left: "50%",
	width: 6,
	marginLeft: -3,
	borderRadius: 3,
	background: palette.slot,
	boxShadow: "0 0 0 1px rgba(255, 255, 255, 0.14)",
});

const Tick = styled.div({
	position: "absolute",
	left: "50%",
	width: 32,
	marginLeft: -16,
	height: 1,
	background: palette.tick,
});

const ScaleLabel = styled.div({
	position: "absolute",
	right: "50%",
	// 数字がつまみに隠れない位置
	marginRight: THUMB_WIDTH / 2 + 5,
	transform: "translateY(50%)",
	fontSize: 13,
	fontWeight: 500,
	lineHeight: 1,
	color: palette.subtext,
	"@container (max-height: 260px)": {
		fontSize: 11,
		"&[data-minor=true]": {display: "none"},
	},
});

// 指を掛けるところがくぼんだ、ミキサーのつまみ
const Thumb = styled.div({
	position: "absolute",
	left: "50%",
	width: THUMB_WIDTH,
	marginLeft: -THUMB_WIDTH / 2,
	height: THUMB_HEIGHT,
	marginBottom: -THUMB_HEIGHT / 2,
	borderRadius: 4,
	background: `linear-gradient(180deg,
		#ffffff 0%, #e6e6e6 16%, #a9afb8 18%, #cfd3d8 47%,
		${palette.navy} 47%, ${palette.navy} 53%,
		#d6d9de 53%, #f1f2f3 82%, #b4b9c1 84%, #8a919c 100%)`,
	boxShadow: "0 4px 5px rgba(0, 0, 0, 0.45)",
});

/**
 * 縦のフェーダー。触れた場所へは飛ばず、触れたところから動かした分だけ動く。
 * プレイ中に見ずに触っても、音量が急に変わらないようにするため。
 */
export const Fader = ({
	label,
	db,
	muted,
	disabled,
	onChange,
}: {
	label: string;
	// 卓の値。まだ分からなければ null
	db: number | null;
	muted: boolean;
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
		<Root style={{opacity: locked ? 0.35 : 1}}>
			<Value
				style={{
					opacity: muted ? 0.45 : 1,
					// 動かしている間は手元の値を目立たせる
					color: local === null ? undefined : palette.accent,
				}}
			>
				{db === null ? (
					"—"
				) : (
					<>
						{formatDb(shownDb)}
						<small>dB</small>
					</>
				)}
			</Value>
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
					{SCALE.map(({db: mark, label: text, minor}) => {
						const bottom = `${dbToPosition(mark) * 100}%`;
						const isZero = mark === 0;
						return (
							<Fragment key={mark}>
								<Tick
									style={{
										bottom,
										// 0 dB は目印になるので目立たせる
										...(isZero
											? {height: 3, marginBottom: -1, background: palette.text}
											: {}),
										...(text ? {} : {width: 20, marginLeft: -10}),
									}}
								/>
								{text && (
									<ScaleLabel
										aria-hidden
										data-minor={minor}
										style={{
											bottom,
											...(isZero ? {color: palette.text, fontWeight: 800} : {}),
										}}
									>
										{text}
									</ScaleLabel>
								)}
							</Fragment>
						);
					})}
					<Slot />
					<Thumb style={{bottom: `${position * 100}%`}} />
				</Travel>
			</TouchArea>
		</Root>
	);
};
