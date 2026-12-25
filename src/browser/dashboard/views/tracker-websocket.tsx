import "../styles/global";

import {useEffect, useState} from "react";
import CssBaseline from "@mui/material/CssBaseline";
import {useReplicant} from "../../use-replicant";
import {render} from "../../render";

const STATES = {
	unconfigured: {color: "#9ca3af", label: "未設定"},
	connecting: {color: "#f59e0b", label: "接続中…"},
	connected: {color: "#22c55e", label: "接続OK"},
	disconnected: {color: "#ef4444", label: "切断"},
};

const formatElapsed = (ms: number) => {
	const sec = Math.max(0, Math.floor(ms / 1000));
	if (sec < 60) return `${sec}秒`;
	const min = Math.floor(sec / 60);
	if (min < 60) return `${min}分`;
	return `${Math.floor(min / 60)}時間${min % 60}分`;
};

const App = () => {
	const status = useReplicant("tracker-websocket-status");

	// 経過時間を進めるため1秒ごとに再描画
	const [now, setNow] = useState(Date.now());
	useEffect(() => {
		const id = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(id);
	}, []);

	if (!status) return null;

	const {color, label} = STATES[status.state];

	return (
		<div style={{padding: 12, fontSize: 13, display: "grid", gap: 6}}>
			<div style={{display: "flex", alignItems: "center", gap: 8}}>
				<span
					style={{
						width: 12,
						height: 12,
						borderRadius: "50%",
						background: color,
						boxShadow:
							status.state === "connected" ? `0 0 6px ${color}` : "none",
						flexShrink: 0,
					}}
				/>
				<span style={{color, fontSize: 16, fontWeight: "bold"}}>{label}</span>
				{status.state !== "unconfigured" && (
					<span style={{opacity: 0.6}}>
						{formatElapsed(now - status.since)}
						{status.state === "disconnected" && "（10秒ごとに再接続します）"}
					</span>
				)}
			</div>
			{status.state === "unconfigured" ? (
				<div>設定の tracker.websocket が空のため、接続していません</div>
			) : (
				<>
					{status.error && (
						<div style={{overflowWrap: "anywhere"}}>理由: {status.error}</div>
					)}
					<div>
						最後の寄付通知:{" "}
						{status.lastMessageAt === null
							? "起動後はまだありません"
							: `${formatElapsed(now - status.lastMessageAt)}前`}
					</div>
					<div style={{opacity: 0.6, overflowWrap: "anywhere"}}>
						{status.url}
					</div>
				</>
			)}
		</div>
	);
};

render(
	<>
		<CssBaseline />
		<App />
	</>,
);
