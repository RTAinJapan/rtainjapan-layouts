import "../styles/global";

import {useState} from "react";

import CssBaseline from "@mui/material/CssBaseline";
import LinearProgress from "@mui/material/LinearProgress";
import {
	createTheme,
	ThemeProvider,
	type PaletteColorOptions,
} from "@mui/material/styles";
import {
	blueGrey,
	brown,
	green,
	lightBlue,
	orange,
	pink,
	purple,
} from "@mui/material/colors";
import Button from "@mui/material/Button";
import IconButton from "@mui/material/IconButton";
import LockIcon from "@mui/icons-material/Lock";
import LockOpenIcon from "@mui/icons-material/LockOpen";
import PauseIcon from "@mui/icons-material/Pause";
import PlayArrowIcon from "@mui/icons-material/PlayArrow";
import SkipPreviousIcon from "@mui/icons-material/SkipPrevious";
import StopIcon from "@mui/icons-material/Stop";
import {ColoredButton} from "../components/lib/colored-button";
import {useReplicant} from "../../use-replicant";
import {render} from "../../render";
import type {SceneSwitch} from "../../../nodecg/generated/scene-switch";

// OBS のシーン・WING のフェーダー・幕間動画をまとめて切り替えるパネル。
// 実際の処理は extension (src/extension/scene-switch.ts) が行う。
// ここでは切替先を送り、OBS の現在のシーンと切替の結果を表示するだけ。
// 幕間動画の選択と再生状況の表示もここで行う (以前は「幕間動画操作」パネルにあった)。
//
// 押すとすぐ配信に出るので、誤って触っても動かないようロックを設ける。
// 開いた直後はロックされていて、右上の鍵ボタンで解除している間だけボタンを押せる。
// 切替を 1 回行うと、またロックがかかる。

type SceneKey = NonNullable<SceneSwitch["target"]>;

const obsConfig = nodecg.bundleConfig.obs;

type SceneButton = {
	key: SceneKey;
	label: string;
	sceneName: string;
	color: PaletteColorOptions;
	// 押したときに確認する文言。イベント中に誤って押すと困るもの (終了時にしか使わないもの) に付ける
	confirm?: string;
	// 2 列ぶんの幅にする
	wide?: boolean;
};

const scenes: SceneButton[] = [
	{
		key: "setup",
		label: "セットアップ",
		sceneName: obsConfig?.setupSceneName ?? "Setup",
		color: blueGrey,
		wide: true,
	},
	{
		key: "deckA",
		label: "A卓開始",
		sceneName: obsConfig?.deckASceneName ?? "Game A",
		color: green,
	},
	{
		key: "deckB",
		label: "B卓開始",
		sceneName: obsConfig?.deckBSceneName ?? "Game B",
		color: lightBlue,
	},
];

// 幕間動画。押すと BGM を下げて動画のシーンへ切り替え、再生する。
// 再生が終わると extension が自動でセットアップへ戻す
const videoScene: SceneButton = {
	key: "video",
	label: "動画再生",
	sceneName: obsConfig?.videoSceneName ?? "動画再生",
	color: purple,
	wide: true,
};

const NO_VIDEO = "none";

const formatTime = (seconds: number) =>
	`${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(
		Math.floor(seconds % 60),
	).padStart(2, "0")}`;

// イベントの終わりにだけ使うシーン。普段のボタンとは分けて置く
const endingScenes: SceneButton[] = [
	{
		key: "credit",
		label: "クレジット",
		sceneName: obsConfig?.creditSceneName ?? "Credit",
		color: brown,
		confirm:
			"クレジットにフェードで切り替えます。A卓・B卓の音を下げ、BGM を上げます。よろしいですか?",
	},
	{
		key: "last",
		label: "最後の告知",
		sceneName: obsConfig?.lastSceneName ?? "Last(告知",
		color: brown,
		confirm:
			"最後の告知にフェードで切り替えます (音は変えません)。よろしいですか?",
	},
];

// カメラは A 卓・B 卓で同じシーンを使い、どちらの卓を映すか (= どちらの音を使うか) を
// 押してから選ぶ。挨拶のときに使うシーンで、どちらの卓になるかはその場で決まるため
const cameraSceneName = obsConfig?.cameraSceneName ?? "Camera Only";
const cameraChoices: Array<{
	key: "cameraA" | "cameraB";
	deck: "A" | "B";
	color: PaletteColorOptions;
}> = [
	{key: "cameraA", deck: "A", color: green},
	{key: "cameraB", deck: "B", color: lightBlue},
];

const buttonStyle: React.CSSProperties = {
	height: 56,
	fontSize: 16,
	fontWeight: 700,
};

// 切替の途中で、いま何をしているか
const phaseLabel: Record<SceneSwitch["phase"], string> = {
	idle: "",
	before: "切替前: 音を下げています (下げ切ってから切り替えます)",
	transition: "トランジション中",
	after: "切替後: 音を戻しています",
};

const theme = createTheme({
	components: {
		MuiButton: {
			defaultProps: {
				variant: "contained",
			},
		},
	},
});

const noteStyle: React.CSSProperties = {
	fontSize: 12,
	lineHeight: 1.3,
	minHeight: 16,
	textAlign: "center",
	overflow: "hidden",
	textOverflow: "ellipsis",
	whiteSpace: "nowrap",
};

const sectionTitleStyle: React.CSSProperties = {
	fontSize: 12,
	opacity: 0.7,
	margin: "8px 0 4px",
	paddingTop: 8,
	borderTop: "1px solid #ccc",
};

const gridStyle: React.CSSProperties = {
	display: "grid",
	gridTemplateColumns: "1fr 1fr",
	gap: 8,
};

const messageStyle = (color: string): React.CSSProperties => ({
	margin: "8px 0 0",
	padding: "6px 8px",
	fontSize: 13,
	borderLeft: `4px solid ${color}`,
	background: `${color}22`,
});

// 幕間動画の手動操作 (再生 / 頭出し / 一時停止 / 停止)。以前の「幕間動画操作」パネルに
// あったものをそのまま移した。グラフィックに直接指示するだけで、シーンや音は変えない。
//   - 一時停止や停止をしても、セットアップへは戻らない。再生し直して最後まで流れれば戻る
//   - bundle config の preventVideoStop が true なら、再生のボタンだけを出す (以前と同じ)
// 不要になったら、App の中の <VideoTransport ... /> をコメントアウトする。
const VideoTransport = ({
	status,
	disabled,
}: {
	status: "play" | "pause";
	disabled: boolean;
}) => {
	const buttons: Array<{
		label: string;
		message: "video:reset" | "video:play" | "video:pause" | "video:stop";
		color: PaletteColorOptions;
		icon: React.ReactNode;
		// この状態のときは押せない
		disabledWhen?: "play" | "pause";
	}> = [
		{
			label: "頭出し",
			message: "video:reset",
			color: lightBlue,
			icon: <SkipPreviousIcon />,
		},
		{
			label: "再生",
			message: "video:play",
			color: green,
			icon: <PlayArrowIcon />,
			disabledWhen: "play",
		},
		{
			label: "一時停止",
			message: "video:pause",
			color: orange,
			icon: <PauseIcon />,
			disabledWhen: "pause",
		},
		{
			label: "停止",
			message: "video:stop",
			color: pink,
			icon: <StopIcon />,
			disabledWhen: "pause",
		},
	];
	const shown = nodecg.bundleConfig.preventVideoStop
		? buttons.filter((b) => b.message === "video:play")
		: buttons;

	return (
		<div
			style={{
				gridColumn: "1 / 3",
				display: "grid",
				gridAutoFlow: "column",
				gridAutoColumns: "1fr",
				gap: 8,
			}}
		>
			{shown.map((b) => (
				<ColoredButton
					key={b.message}
					color={b.color}
					ButtonProps={{
						title: b.label,
						"aria-label": b.label,
						disabled: disabled || status === b.disabledWhen,
						onClick: () => {
							nodecg.sendMessage(b.message);
						},
					}}
				>
					{b.icon}
				</ColoredButton>
			))}
		</div>
	);
};

const App = () => {
	const currentScene = useReplicant("obs-current-scene");
	const status = useReplicant("scene-switch");
	const video = useReplicant("video-control");
	const videos = useReplicant("assets:interval-video");
	const assignment = useReplicant("audio-assignment");
	// カメラのボタンを押して、映す卓を選んでいる途中か
	const [choosingCamera, setChoosingCamera] = useState(false);
	// ロック中はどのボタンも押せない。このパネルを開いている画面ごとの状態
	const [locked, setLocked] = useState(true);

	const lock = () => {
		setLocked(true);
		setChoosingCamera(false);
	};
	// 切替を指示する。続けて誤って押さないよう、指示したらロックする
	const switchTo = (key: SceneKey) => {
		lock();
		nodecg.sendMessage("scene:switch", key);
	};

	const obsConnected = Boolean(currentScene);
	const running = status?.running ?? false;
	const currentDeck = assignment?.current?.deck ?? null;
	const onVideo = obsConnected && currentScene === videoScene.sceneName;

	// カメラのシーンを表示中で、映している卓 (このパネルから切り替えたときだけ分かる)
	const onCamera = obsConnected && currentScene === cameraSceneName;
	const cameraDeck =
		onCamera && !status?.error
			? (cameraChoices.find((c) => c.key === status?.target)?.deck ?? null)
			: null;

	// ボタンの下に出す補足
	const noteOf = (key: SceneKey): string => {
		if (key === "credit") return "A卓・B卓を下げて BGM を上げる";
		if (key === "last") return "音は変えない";
		if (key === "video") {
			return video
				? "終わると自動でセットアップへ戻ります"
				: "動画が選択されていません";
		}
		if (key === "deckA" && currentDeck === "A") return "現在のゲームの卓";
		if (key === "deckB" && currentDeck === "B") return "現在のゲームの卓";
		return "";
	};

	const sceneButton = (scene: SceneButton) => {
		const onProgram = obsConnected && currentScene === scene.sceneName;
		return (
			<div
				key={scene.key}
				style={{minWidth: 0, gridColumn: scene.wide ? "1 / 3" : undefined}}
			>
				<ColoredButton
					color={scene.color}
					ButtonProps={{
						fullWidth: true,
						size: "large",
						// 表示中のシーンは押せない代わりに枠で示す
						variant: onProgram ? "outlined" : "contained",
						disabled:
							locked ||
							!obsConnected ||
							running ||
							onProgram ||
							(scene.key === "video" && !video),
						style: buttonStyle,
						onClick: () => {
							if (scene.confirm && !confirm(scene.confirm)) return;
							switchTo(scene.key);
						},
					}}
				>
					{onProgram ? `${scene.label} (表示中)` : scene.label}
				</ColoredButton>
				<div style={noteStyle} title={noteOf(scene.key)}>
					{noteOf(scene.key)}
				</div>
			</div>
		);
	};

	return (
		<ThemeProvider theme={theme}>
			<div style={{padding: 8}}>
				<div
					style={{
						display: "flex",
						alignItems: "center",
						gap: 8,
						fontSize: 13,
						marginBottom: 8,
					}}
				>
					<div style={{flex: 1, minWidth: 0}}>
						{obsConnected ? (
							<>
								OBS のシーン: <b>{currentScene}</b>
							</>
						) : (
							<span style={{color: "#d32f2f"}}>
								OBS に接続していません (切り替えられません)
							</span>
						)}
					</div>
					<IconButton
						size='small'
						color={locked ? "default" : "warning"}
						title={locked ? "ロックを解除する" : "ロックする"}
						aria-label={locked ? "ロックを解除する" : "ロックする"}
						aria-pressed={!locked}
						onClick={() => (locked ? setLocked(false) : lock())}
					>
						{locked ? <LockIcon /> : <LockOpenIcon />}
					</IconButton>
				</div>
				<div style={gridStyle}>
					{scenes.map(sceneButton)}
					{choosingCamera ? (
						<>
							{cameraChoices.map((choice) => (
								<div key={choice.key} style={{minWidth: 0}}>
									<ColoredButton
										color={choice.color}
										ButtonProps={{
											fullWidth: true,
											size: "large",
											disabled:
												locked ||
												!obsConnected ||
												running ||
												cameraDeck === choice.deck,
											style: buttonStyle,
											onClick: () => switchTo(choice.key),
										}}
									>
										カメラ: {choice.deck}卓
									</ColoredButton>
									<div style={noteStyle}>
										{cameraDeck === choice.deck
											? "表示中"
											: currentDeck === choice.deck
												? "現在のゲームの卓"
												: ""}
									</div>
								</div>
							))}
							<div style={{gridColumn: "1 / 3", textAlign: "center"}}>
								<span style={{fontSize: 13, marginRight: 8}}>
									カメラで映す卓 (音もその卓になります) を選んでください
								</span>
								<Button
									variant='text'
									size='small'
									onClick={() => setChoosingCamera(false)}
								>
									やめる
								</Button>
							</div>
						</>
					) : (
						<div style={{gridColumn: "1 / 3", minWidth: 0}}>
							<ColoredButton
								color={orange}
								ButtonProps={{
									fullWidth: true,
									size: "large",
									// 表示中でも、映す卓を変えられるように押せるままにする
									variant: onCamera ? "outlined" : "contained",
									disabled: locked || !obsConnected || running,
									style: buttonStyle,
									onClick: () => setChoosingCamera(true),
								}}
							>
								{onCamera
									? `カメラ (表示中${cameraDeck ? `: ${cameraDeck}卓` : ""})`
									: "カメラ"}
							</ColoredButton>
							<div style={noteStyle}>押したあとに A卓 / B卓 を選びます</div>
						</div>
					)}
				</div>
				<div style={sectionTitleStyle}>幕間動画</div>
				<div style={gridStyle}>
					<select
						aria-label='動画選択'
						style={{gridColumn: "1 / 3", width: "100%", height: 32}}
						value={video?.path || NO_VIDEO}
						// 再生中や動画のシーンを表示中は、流している動画を差し替えない
						disabled={locked || running || onVideo || video?.status === "play"}
						onChange={(e) => {
							const path = e.currentTarget.value;
							nodecg.sendMessage("video:init", path !== NO_VIDEO ? path : null);
						}}
					>
						<option value={NO_VIDEO}>-</option>
						{[...(videos ?? [])]
							.sort((a, b) => a.name.localeCompare(b.name))
							.map((v) => (
								<option key={v.url} value={v.url}>
									{v.name}
								</option>
							))}
					</select>
					{sceneButton(videoScene)}
					{video && video.duration > 0 && (
						<div
							style={{
								gridColumn: "1 / 3",
								display: "flex",
								alignItems: "center",
								gap: 8,
								fontSize: 13,
							}}
						>
							<span style={{whiteSpace: "nowrap"}}>
								{formatTime(video.current)} / {formatTime(video.duration)}
							</span>
							<LinearProgress
								style={{flex: 1}}
								variant='determinate'
								value={Math.min(100, (video.current / video.duration) * 100)}
							/>
						</div>
					)}
					{/* 手動操作。不要になったら次の 1 行をコメントアウトする */}
					{video && <VideoTransport status={video.status} disabled={locked} />}
				</div>
				<div style={sectionTitleStyle}>イベント終了時</div>
				<div style={gridStyle}>{endingScenes.map(sceneButton)}</div>
				<div style={{height: 4, marginTop: 4}}>
					{running && <LinearProgress />}
				</div>
				<div style={{...noteStyle, marginTop: 4}}>
					{running ? phaseLabel[status?.phase ?? "idle"] : ""}
				</div>
				{status?.error && (
					<div style={messageStyle("#d32f2f")}>
						切り替えていません: {status.error}
					</div>
				)}
				{status?.warnings.map((warning) => (
					<div key={warning} style={messageStyle("#ed6c02")}>
						{warning}
					</div>
				))}
			</div>
		</ThemeProvider>
	);
};

render(
	<>
		<CssBaseline />
		<App />
	</>,
);
