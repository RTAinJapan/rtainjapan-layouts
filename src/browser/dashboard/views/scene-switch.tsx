import "../styles/global";

import {useState} from "react";

import CssBaseline from "@mui/material/CssBaseline";
import LinearProgress from "@mui/material/LinearProgress";
import {
	createTheme,
	ThemeProvider,
	type PaletteColorOptions,
} from "@mui/material/styles";
import {blueGrey, green, lightBlue, orange, purple} from "@mui/material/colors";
import Button from "@mui/material/Button";
import {ColoredButton} from "../components/lib/colored-button";
import {useReplicant} from "../../use-replicant";
import {render} from "../../render";
import type {SceneSwitch} from "../../../nodecg/generated/scene-switch";

// OBS のシーン・WING のフェーダー・幕間動画をまとめて切り替えるパネル。
// 実際の処理は extension (src/extension/scene-switch.ts) が行う。
// ここでは切替先を送り、OBS の現在のシーンと切替の結果を表示するだけ。

type SceneKey = NonNullable<SceneSwitch["target"]>;

const obsConfig = nodecg.bundleConfig.obs;

const scenes: Array<{
	key: SceneKey;
	label: string;
	sceneName: string;
	color: PaletteColorOptions;
}> = [
	{
		key: "setup",
		label: "セットアップ",
		sceneName: obsConfig?.setupSceneName ?? "Setup",
		color: blueGrey,
	},
	{
		key: "video",
		label: "動画再生",
		sceneName: obsConfig?.videoSceneName ?? "動画再生",
		color: purple,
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

const messageStyle = (color: string): React.CSSProperties => ({
	margin: "8px 0 0",
	padding: "6px 8px",
	fontSize: 13,
	borderLeft: `4px solid ${color}`,
	background: `${color}22`,
});

const App = () => {
	const currentScene = useReplicant("obs-current-scene");
	const status = useReplicant("scene-switch");
	const video = useReplicant("video-control");
	const videos = useReplicant("assets:interval-video");
	const assignment = useReplicant("audio-assignment");
	// カメラのボタンを押して、映す卓を選んでいる途中か
	const [choosingCamera, setChoosingCamera] = useState(false);

	const obsConnected = Boolean(currentScene);
	const running = status?.running ?? false;
	const currentDeck = assignment?.current?.deck ?? null;
	const videoName = video
		? (videos?.find((v) => v.url === video.path)?.name ?? video.path)
		: null;

	// カメラのシーンを表示中で、映している卓 (このパネルから切り替えたときだけ分かる)
	const onCamera = obsConnected && currentScene === cameraSceneName;
	const cameraDeck =
		onCamera && !status?.error
			? (cameraChoices.find((c) => c.key === status?.target)?.deck ?? null)
			: null;

	// ボタンの下に出す補足
	const noteOf = (key: SceneKey): string => {
		if (key === "video") return videoName ?? "動画が選択されていません";
		if (key === "deckA" && currentDeck === "A") return "現在のゲームの卓";
		if (key === "deckB" && currentDeck === "B") return "現在のゲームの卓";
		return "";
	};

	return (
		<ThemeProvider theme={theme}>
			<div style={{padding: 8}}>
				<div style={{fontSize: 13, marginBottom: 8}}>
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
				<div
					style={{
						display: "grid",
						gridTemplateColumns: "1fr 1fr",
						gap: 8,
					}}
				>
					{scenes.map((scene) => {
						const onProgram = obsConnected && currentScene === scene.sceneName;
						return (
							<div key={scene.key} style={{minWidth: 0}}>
								<ColoredButton
									color={scene.color}
									ButtonProps={{
										fullWidth: true,
										size: "large",
										// 表示中のシーンは押せない代わりに枠で示す
										variant: onProgram ? "outlined" : "contained",
										disabled:
											!obsConnected ||
											running ||
											onProgram ||
											(scene.key === "video" && !video),
										style: buttonStyle,
										onClick: () => {
											setChoosingCamera(false);
											nodecg.sendMessage("scene:switch", scene.key);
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
					})}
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
												!obsConnected || running || cameraDeck === choice.deck,
											style: buttonStyle,
											onClick: () => {
												setChoosingCamera(false);
												nodecg.sendMessage("scene:switch", choice.key);
											},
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
									disabled: !obsConnected || running,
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
