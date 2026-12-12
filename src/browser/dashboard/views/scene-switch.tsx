import "../styles/global";

import CssBaseline from "@mui/material/CssBaseline";
import LinearProgress from "@mui/material/LinearProgress";
import {
	createTheme,
	ThemeProvider,
	type PaletteColorOptions,
} from "@mui/material/styles";
import {blueGrey, green, lightBlue, purple} from "@mui/material/colors";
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

	const obsConnected = Boolean(currentScene);
	const running = status?.running ?? false;
	const currentDeck = assignment?.current?.deck ?? null;
	const videoName = video
		? (videos?.find((v) => v.url === video.path)?.name ?? video.path)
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
										style: {height: 56, fontSize: 16, fontWeight: 700},
										onClick: () => {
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
