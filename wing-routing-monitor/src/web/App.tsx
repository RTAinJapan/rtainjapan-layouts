import {useEffect, useState} from "react";
import type {LinkState, WingStatus} from "../shared/types";
import {Matrix} from "./components/Matrix";
import {Settings} from "./components/Settings";
import {useAppState} from "./store";

const LINK_TEXT: Record<LinkState, string> = {
	disabled: "未設定",
	waiting: "応答なし",
	ok: "OK",
};

const Chip = ({
	label,
	state,
	title,
}: {
	label: string;
	state: LinkState | "server-ok" | "server-ng";
	title?: string;
}) => {
	const cls =
		state === "ok" || state === "server-ok"
			? "chip-ok"
			: state === "waiting" || state === "server-ng"
			? "chip-ng"
			: "chip-off";
	const text =
		state === "server-ok"
			? "OK"
			: state === "server-ng"
			? "切断"
			: LINK_TEXT[state];
	return (
		<span className={`chip ${cls}`} title={title}>
			<span className='chip-dot' />
			{label}: {text}
		</span>
	);
};

const sinceText = (at: number | null, now: number) =>
	at === null ? "未受信" : `${Math.max(0, Math.round((now - at) / 1000))}秒前`;

const StatusBar = ({status, now}: {status: WingStatus | null; now: number}) => {
	const connected = useAppState((s) => s.connected);
	return (
		<div className='status'>
			<Chip label='画面' state={connected ? "server-ok" : "server-ng"} />
			{status && (
				<>
					<Chip
						label='OSC'
						state={status.osc}
						title={`最終受信: ${sinceText(status.oscLastRxAt, now)}`}
					/>
					<Chip
						label='メーター'
						state={status.meter}
						title={`最終受信: ${sinceText(status.meterLastRxAt, now)}`}
					/>
					{status.address && (
						<span className='status-text' title={status.consoleInfo}>
							{status.address}
							{status.eventSubscription ? " (イベント購読)" : ""}
						</span>
					)}
					{status.lastError && status.osc !== "ok" && (
						<span className='status-error'>{status.lastError}</span>
					)}
				</>
			)}
		</div>
	);
};

const Legend = () => (
	<div className='legend'>
		<span className='legend-item'>
			<span className='lg lg-on' />
			送られる設定
		</span>
		<span className='legend-item'>
			<span className='lg lg-flow' />
			今まさに音が流れ込んでいる
		</span>
		<span className='legend-item'>
			<span className='lg lg-blocked' />
			設定はあるが入力がミュート
		</span>
		<span className='legend-item'>
			<span className='lg lg-off' />
			送られない
		</span>
		<span className='legend-item'>
			<span className='lg lg-na' />
			経路なし
		</span>
		<span className='legend-item legend-note'>
			PRE / POST = センドのタップ位置、* = pre always on
		</span>
	</div>
);

export const App = () => {
	const config = useAppState((s) => s.config);
	const strips = useAppState((s) => s.strips);
	const status = useAppState((s) => s.status);
	const [settingsOpen, setSettingsOpen] = useState(false);
	const [now, setNow] = useState(Date.now());

	useEffect(() => {
		const id = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(id);
	}, []);

	useEffect(() => {
		if (config && !config.wing.address) setSettingsOpen(true);
		// 初回の設定読込時のみ
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [config === null]);

	return (
		<div className='app'>
			<header className='topbar'>
				<h1>WING Routing Monitor</h1>
				<StatusBar status={status} now={now} />
				<div className='topbar-spacer' />
				<span
					className='readonly-note'
					title='このアプリは WING の設定を一切変更しません'
				>
					読み取り専用
				</span>
				<button type='button' onClick={() => setSettingsOpen(true)}>
					設定
				</button>
			</header>
			<Legend />
			{config ? (
				<Matrix config={config} strips={strips} />
			) : (
				<p className='empty-hint'>サーバに接続中…</p>
			)}
			{settingsOpen && config && (
				<Settings config={config} onClose={() => setSettingsOpen(false)} />
			)}
		</div>
	);
};
