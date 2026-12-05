// セットアップカウンターの設定パネル。
// 期間・間隔の設定、再生する動画の選択、動画ごとの目印 (加算タイミング) の登録を行う。

import "../styles/global";

import {useEffect, useRef, useState} from "react";
import moment from "moment";
import {createTheme, ThemeProvider} from "@mui/material/styles";
import CssBaseline from "@mui/material/CssBaseline";
import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import Divider from "@mui/material/Divider";
import MenuItem from "@mui/material/MenuItem";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import {render} from "../../render";
import {useReplicant} from "../../use-replicant";
import {
	estimateCount,
	pickVideo,
} from "../../graphics/components/setup-counter/logic";
import type {SetupCounter} from "../../../nodecg/generated/setup-counter";

const counterRep = nodecg.Replicant("setup-counter");

type Video = SetupCounter["videos"][string];

const update = (fn: (value: SetupCounter) => void) => {
	if (counterRep.value) {
		fn(counterRep.value);
	}
};

const updateVideo = (sum: string, base: Video, fn: (video: Video) => Video) => {
	update((value) => {
		value.videos = {...value.videos, [sum]: fn(value.videos[sum] ?? base)};
	});
};

const roundMs = (seconds: number) => Math.round(seconds * 1000) / 1000;

const toLocalInput = (epoch: number) =>
	epoch > 0 ? moment(epoch).format("YYYY-MM-DDTHH:mm:ss") : "";

const fromLocalInput = (text: string) => {
	if (!text) {
		return 0;
	}
	const time = new Date(text).getTime();
	return Number.isFinite(time) ? time : 0;
};

/** 入力途中の値で Replicant を更新しないよう、確定 (blur / Enter) 時に反映する数値欄 */
const NumberField = ({
	label,
	value,
	onCommit,
	step,
	min,
	integer,
	width,
}: {
	label?: string;
	value: number;
	onCommit: (value: number) => void;
	step?: number;
	min?: number;
	integer?: boolean;
	width?: number;
}) => {
	const [text, setText] = useState(String(value));
	const [prevValue, setPrevValue] = useState(value);
	if (prevValue !== value) {
		setPrevValue(value);
		setText(String(value));
	}

	const commit = () => {
		let parsed = Number(text);
		if (text.trim() === "" || !Number.isFinite(parsed)) {
			setText(String(value));
			return;
		}
		if (integer) {
			parsed = Math.round(parsed);
		}
		if (min !== undefined && parsed < min) {
			parsed = min;
		}
		setText(String(parsed));
		if (parsed !== value) {
			onCommit(parsed);
		}
	};

	return (
		<TextField
			label={label}
			size='small'
			type='number'
			value={text}
			onChange={(e) => {
				setText(e.target.value);
			}}
			onBlur={commit}
			onKeyDown={(e) => {
				if (e.key === "Enter") {
					commit();
				}
			}}
			slotProps={{htmlInput: {step, min}}}
			style={{width: width ?? 120}}
		/>
	);
};

const useNow = (intervalMs: number) => {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		const interval = setInterval(() => {
			setNow(Date.now());
		}, intervalMs);
		return () => {
			clearInterval(interval);
		};
	}, [intervalMs]);
	return now;
};

const Status = ({config}: {config: SetupCounter}) => {
	const now = useNow(1000);
	const estimate = estimateCount(now, config);
	const state =
		config.startTime <= 0
			? "開始日時が未設定"
			: now < config.startTime
				? "開始前"
				: config.endTime > config.startTime && now >= config.endTime
					? "終了"
					: "カウント中";
	return (
		<Stack direction='row' spacing={2} sx={{alignItems: "baseline"}}>
			<Typography variant='h5'>{estimate.toLocaleString()}</Typography>
			<Typography variant='body2' color='text.secondary'>
				日時からの概算値 ({state})
			</Typography>
		</Stack>
	);
};

const PeriodSettings = ({config}: {config: SetupCounter}) => {
	return (
		<Stack spacing={1.5}>
			<Stack direction='row' spacing={1}>
				<TextField
					label='開始日時'
					size='small'
					type='datetime-local'
					value={toLocalInput(config.startTime)}
					onChange={(e) => {
						update((value) => {
							value.startTime = fromLocalInput(e.target.value);
						});
					}}
					slotProps={{inputLabel: {shrink: true}, htmlInput: {step: 1}}}
				/>
				<TextField
					label='終了日時 (空欄なら終了なし)'
					size='small'
					type='datetime-local'
					value={toLocalInput(config.endTime)}
					onChange={(e) => {
						update((value) => {
							value.endTime = fromLocalInput(e.target.value);
						});
					}}
					slotProps={{inputLabel: {shrink: true}, htmlInput: {step: 1}}}
				/>
			</Stack>
			<Stack direction='row' spacing={1}>
				<NumberField
					label='1カウントの秒数'
					value={config.intervalSeconds}
					step={0.1}
					min={0.1}
					onCommit={(v) => {
						update((value) => {
							value.intervalSeconds = v;
						});
					}}
				/>
				<NumberField
					label='許容幅'
					value={config.tolerance}
					integer
					min={0}
					onCommit={(v) => {
						update((value) => {
							value.tolerance = v;
						});
					}}
				/>
				<NumberField
					label='タイミング補正 (ms)'
					value={config.offsetMs}
					step={10}
					width={150}
					onCommit={(v) => {
						update((value) => {
							value.offsetMs = v;
						});
					}}
				/>
			</Stack>
			<Typography variant='caption' color='text.secondary'>
				許容幅:
				動画の目印で加算するとき、概算値からこのカウント数以上は離れないように調整します。
				タイミング補正: 正の値で遅く、負の値で早く加算します。
			</Typography>
		</Stack>
	);
};

const MarkerEditor = ({
	config,
	asset,
	registeredSums,
}: {
	config: SetupCounter;
	asset: {sum: string; name: string; url: string};
	registeredSums: string[];
}) => {
	const videoRef = useRef<HTMLVideoElement>(null);
	const base: Video = {name: asset.name, duration: 0, markers: []};
	const entry = config.videos[asset.sum];
	const markers = entry?.markers ?? [];
	const duration = entry?.duration ?? 0;
	const [copyFrom, setCopyFrom] = useState("");

	const setMarkers = (next: number[]) => {
		const sorted = [...new Set(next.map(roundMs))].sort((a, b) => a - b);
		updateVideo(asset.sum, base, (video) => ({...video, markers: sorted}));
	};

	const copyCandidates = registeredSums.filter(
		(sum) => sum !== asset.sum && (config.videos[sum]?.markers.length ?? 0) > 0,
	);
	const outOfRange = duration > 0 ? markers.filter((m) => m >= duration) : [];

	return (
		<Stack spacing={1.5}>
			<video
				ref={videoRef}
				key={asset.sum}
				src={`${asset.url}?sum=${asset.sum}`}
				controls
				muted
				style={{width: "100%", background: "black"}}
				onLoadedMetadata={(e) => {
					const measured = e.currentTarget.duration;
					if (Number.isFinite(measured) && measured > 0) {
						const rounded = roundMs(measured);
						if (entry?.duration !== rounded || entry?.name !== asset.name) {
							updateVideo(asset.sum, base, (video) => ({
								...video,
								name: asset.name,
								duration: rounded,
							}));
						}
					}
				}}
			/>
			<Stack direction='row' spacing={1} sx={{alignItems: "center"}}>
				<Button
					variant='contained'
					onClick={() => {
						const video = videoRef.current;
						if (video) {
							setMarkers([...markers, video.currentTime]);
						}
					}}
				>
					現在位置を目印に追加
				</Button>
				<Typography variant='body2' color='text.secondary'>
					動画長 {duration > 0 ? `${duration.toFixed(3)}秒` : "測定中"} / 目印{" "}
					{markers.length}個
					{duration > 0 && markers.length > 0
						? ` (平均 ${(duration / markers.length).toFixed(1)}秒ごと)`
						: ""}
				</Typography>
			</Stack>
			{markers.length === 0 && (
				<Alert severity='warning'>
					この動画には目印が未登録です。登録するまでは日時からの概算だけで表示します。
				</Alert>
			)}
			{outOfRange.length > 0 && (
				<Alert severity='error'>
					動画の長さを超えている目印があります: {outOfRange.join(", ")}
				</Alert>
			)}
			<Stack spacing={1}>
				{markers.map((marker, index) => (
					<Stack
						key={`${index}-${marker}`}
						direction='row'
						spacing={1}
						sx={{alignItems: "center"}}
					>
						<Typography variant='body2' style={{width: 32}}>
							{index + 1}
						</Typography>
						<NumberField
							value={marker}
							step={0.01}
							min={0}
							onCommit={(v) => {
								setMarkers(markers.map((m, i) => (i === index ? v : m)));
							}}
						/>
						<Button
							size='small'
							onClick={() => {
								const video = videoRef.current;
								if (video) {
									video.currentTime = marker;
								}
							}}
						>
							移動
						</Button>
						<Button
							size='small'
							color='error'
							onClick={() => {
								setMarkers(markers.filter((_, i) => i !== index));
							}}
						>
							削除
						</Button>
					</Stack>
				))}
			</Stack>
			{copyCandidates.length > 0 && (
				<Stack direction='row' spacing={1} sx={{alignItems: "center"}}>
					<TextField
						select
						size='small'
						label='他の動画の目印をコピー'
						value={copyFrom}
						onChange={(e) => {
							setCopyFrom(e.target.value);
						}}
						style={{minWidth: 240}}
					>
						{copyCandidates.map((sum) => (
							<MenuItem key={sum} value={sum}>
								{config.videos[sum]?.name} ({sum.slice(0, 7)})
							</MenuItem>
						))}
					</TextField>
					<Button
						disabled={!copyFrom}
						onClick={() => {
							const source = config.videos[copyFrom];
							if (
								source &&
								(markers.length === 0 ||
									window.confirm(
										"登録済みの目印を上書きします。よろしいですか？",
									))
							) {
								setMarkers(source.markers);
							}
						}}
					>
						コピー
					</Button>
				</Stack>
			)}
			{markers.length > 0 && (
				<div>
					<Button
						size='small'
						color='error'
						onClick={() => {
							if (
								window.confirm(
									"この動画の目印をすべて削除します。よろしいですか？",
								)
							) {
								setMarkers([]);
							}
						}}
					>
						目印をすべて削除
					</Button>
				</div>
			)}
		</Stack>
	);
};

const DisplaySettings = ({config}: {config: SetupCounter}) => {
	const {display} = config;
	const set = <K extends keyof SetupCounter["display"]>(
		key: K,
		v: SetupCounter["display"][K],
	) => {
		update((value) => {
			value.display = {...value.display, [key]: v};
		});
	};
	return (
		<Stack spacing={1.5}>
			<Stack direction='row' spacing={1}>
				<NumberField
					label='X'
					value={display.x}
					onCommit={(v) => set("x", v)}
				/>
				<NumberField
					label='Y'
					value={display.y}
					onCommit={(v) => set("y", v)}
				/>
				<NumberField
					label='幅'
					value={display.width}
					min={0}
					onCommit={(v) => set("width", v)}
				/>
			</Stack>
			<Stack direction='row' spacing={1}>
				<NumberField
					label='文字サイズ'
					value={display.fontSize}
					min={1}
					onCommit={(v) => set("fontSize", v)}
				/>
				<NumberField
					label='桁数'
					value={display.digits}
					integer
					min={1}
					onCommit={(v) => set("digits", v)}
				/>
				<TextField
					select
					size='small'
					label='揃え'
					value={display.align}
					onChange={(e) => {
						set("align", e.target.value as SetupCounter["display"]["align"]);
					}}
					style={{width: 120}}
				>
					<MenuItem value='left'>左</MenuItem>
					<MenuItem value='center'>中央</MenuItem>
					<MenuItem value='right'>右</MenuItem>
				</TextField>
				<TextField
					size='small'
					label='色'
					type='color'
					value={display.color}
					onChange={(e) => {
						set("color", e.target.value);
					}}
					style={{width: 80}}
				/>
			</Stack>
		</Stack>
	);
};

const App = () => {
	const config = useReplicant("setup-counter");
	const assets = useReplicant("assets:setup-background-video");

	if (!config) {
		return null;
	}

	const asset = pickVideo(assets, config.activeVideo);
	const assetSums = new Set(assets?.map((a) => a.sum));
	const registeredSums = Object.keys(config.videos);

	return (
		<Stack spacing={2} style={{padding: 12}}>
			<Status config={config} />
			<Divider />
			<Typography variant='subtitle2'>期間・間隔</Typography>
			<PeriodSettings config={config} />
			<Divider />
			<Typography variant='subtitle2'>動画と目印</Typography>
			{!asset ? (
				<Alert severity='info'>
					アセット「セットアップ背景動画」に動画をアップロードしてください。
				</Alert>
			) : (
				<>
					<TextField
						select
						size='small'
						label='再生する動画'
						value={asset.sum}
						onChange={(e) => {
							update((value) => {
								value.activeVideo = e.target.value;
							});
						}}
					>
						{assets?.map((a) => (
							<MenuItem key={a.sum} value={a.sum}>
								{a.base}
								{(config.videos[a.sum]?.markers.length ?? 0) > 0
									? ` (目印 ${config.videos[a.sum]?.markers.length}個)`
									: " (目印未登録)"}
							</MenuItem>
						))}
					</TextField>
					<MarkerEditor
						config={config}
						asset={asset}
						registeredSums={registeredSums}
					/>
					{registeredSums.some((sum) => !assetSums.has(sum)) && (
						<Typography variant='caption' color='text.secondary'>
							削除・差し替え済みの動画の登録も残っています
							(上の「コピー」で流用できます)。
						</Typography>
					)}
				</>
			)}
			<Divider />
			<Typography variant='subtitle2'>表示位置 (1920x1080 基準)</Typography>
			<DisplaySettings config={config} />
		</Stack>
	);
};

const theme = createTheme();

render(
	<>
		<CssBaseline />
		<ThemeProvider theme={theme}>
			<App />
		</ThemeProvider>
	</>,
);
