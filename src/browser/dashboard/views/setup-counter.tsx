// セットアップカウンターの設定パネル。
// 開始日時・間隔の設定、再生する動画の選択、加算タイミング (全動画で共通) の登録を行う。
// 本番中に触らないよう、ロック中は設定を変更できない。

import "../styles/global";

import {useEffect, useRef, useState} from "react";
import moment from "moment";
import {createTheme, ThemeProvider} from "@mui/material/styles";
import CssBaseline from "@mui/material/CssBaseline";
import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import Divider from "@mui/material/Divider";
import IconButton from "@mui/material/IconButton";
import MenuItem from "@mui/material/MenuItem";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import LockIcon from "@mui/icons-material/Lock";
import LockOpenIcon from "@mui/icons-material/LockOpen";
import Typography from "@mui/material/Typography";
import {render} from "../../render";
import {useReplicant} from "../../use-replicant";
import {
	estimateCount,
	pickVideo,
} from "../../graphics/components/setup-counter/logic";
import type {SetupCounter} from "../../../nodecg/generated/setup-counter";

const counterRep = nodecg.Replicant("setup-counter");

/** 設定を変更する。ロック中は何もしない */
const update = (fn: (value: SetupCounter) => void) => {
	if (counterRep.value && !counterRep.value.locked) {
		fn(counterRep.value);
	}
};

const setLocked = (locked: boolean) => {
	if (counterRep.value) {
		counterRep.value.locked = locked;
	}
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
	disabled,
}: {
	label?: string;
	value: number;
	onCommit: (value: number) => void;
	step?: number;
	min?: number;
	integer?: boolean;
	disabled?: boolean;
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
			disabled={disabled}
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
			style={{width: 120}}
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
	// 開始日時を元に、概算値を算出
	const now = useNow(1000);
	const estimate = estimateCount(now, config);
	return (
		<Stack direction='row' spacing={2} sx={{alignItems: "baseline"}}>
			<Typography variant='body2' color='text.secondary'>
				概算：
			</Typography>
			<Typography variant='h5'>{estimate.toLocaleString()}</Typography>
		</Stack>
	);
};

const CountSettings = ({config}: {config: SetupCounter}) => {
	return (
		<Stack spacing={1.5}>
			<Stack direction='row' spacing={1}>
				<TextField
					label='開始日時'
					size='small'
					type='datetime-local'
					disabled={config.locked}
					value={toLocalInput(config.startTime)}
					onChange={(e) => {
						update((value) => {
							value.startTime = fromLocalInput(e.target.value);
						});
					}}
					slotProps={{inputLabel: {shrink: true}, htmlInput: {step: 1}}}
				/>
			</Stack>
			<Stack direction='row' spacing={1}>
				<NumberField
					label='カウント間隔'
					value={config.intervalSeconds}
					disabled={config.locked}
					step={0.1}
					min={0.1}
					onCommit={(v) => {
						update((value) => {
							value.intervalSeconds = v;
						});
					}}
				/>
				<NumberField
					label='許容誤差'
					value={config.tolerance}
					disabled={config.locked}
					integer
					min={0}
					onCommit={(v) => {
						update((value) => {
							value.tolerance = v;
						});
					}}
				/>
			</Stack>
		</Stack>
	);
};

const MarkerEditor = ({
	config,
	asset,
}: {
	config: SetupCounter;
	asset: {sum: string; name: string; url: string};
}) => {
	const videoRef = useRef<HTMLVideoElement>(null);
	const {markers} = config;
	// 動画長はプレビューで測るだけで保存しない (動画を切り替えたら測り直す)
	const [measured, setMeasured] = useState({sum: "", duration: 0});
	const duration = measured.sum === asset.sum ? measured.duration : 0;

	const setMarkers = (next: number[]) => {
		const sorted = [...new Set(next.map(roundMs))].sort((a, b) => a - b);
		update((value) => {
			value.markers = sorted;
		});
	};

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
					const value = e.currentTarget.duration;
					if (Number.isFinite(value) && value > 0) {
						setMeasured({sum: asset.sum, duration: roundMs(value)});
					}
				}}
			/>
			<Stack direction='row' spacing={1} sx={{alignItems: "center"}}>
				<Button
					variant='contained'
					disabled={config.locked}
					onClick={() => {
						const video = videoRef.current;
						if (video) {
							setMarkers([...markers, video.currentTime]);
						}
					}}
				>
					現在位置をカウントタイミングに追加
				</Button>
				<Typography variant='body2' color='text.secondary'>
					動画長: {duration > 0 ? `${duration.toFixed(3)}秒` : "測定中"}
				</Typography>
			</Stack>
			{markers.length === 0 && (
				<Alert severity='warning'>カウントタイミングを登録してください</Alert>
			)}
			{outOfRange.length > 0 && (
				<Alert severity='error'>動画の長さを超えた指定があります</Alert>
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
							disabled={config.locked}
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
							disabled={config.locked}
							onClick={() => {
								setMarkers(markers.filter((_, i) => i !== index));
							}}
						>
							削除
						</Button>
					</Stack>
				))}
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

	return (
		<Stack spacing={2} style={{padding: 12}}>
			<Stack
				direction='row'
				sx={{justifyContent: "space-between", alignItems: "center"}}
			>
				<Status config={config} />
				<IconButton
					aria-label={config.locked ? "ロックを解除" : "設定をロック"}
					aria-pressed={config.locked}
					color={config.locked ? "primary" : "default"}
					onClick={() => {
						setLocked(!config.locked);
					}}
				>
					{config.locked ? <LockIcon /> : <LockOpenIcon />}
				</IconButton>
			</Stack>
			<Divider />
			<Typography variant='subtitle2'>開始日時・カウント間隔</Typography>
			<CountSettings config={config} />
			<Divider />
			<Typography variant='subtitle2'>動画・カウントタイミング</Typography>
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
						disabled={config.locked}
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
							</MenuItem>
						))}
					</TextField>
					<MarkerEditor config={config} asset={asset} />
				</>
			)}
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
