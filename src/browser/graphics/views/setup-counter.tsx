// セットアップ背景動画 + カウンター表示。
//
// OBS ではセットアップシーンの背景 (メディアソース) の代わりにこのページを
// ブラウザソースとして置き、その上に break.html を重ねる。
// 使わないときは OBS から外すだけでよく、他のグラフィックやサーバー側には影響しない。

import "modern-normalize/modern-normalize.css";

import {useCallback, useEffect, useRef, useState} from "react";
import {render} from "../../render.js";
import {useReplicant} from "../../use-replicant";
import {useFitViewport} from "../components/lib/use-fit-viewport";
import {TimerText} from "../components/lib/text";
import {
	advanceOnMarker,
	countCrossedMarkers,
	estimateCount,
	followEstimate,
	formatCount,
	pickVideo,
	type CounterConfig,
} from "../components/setup-counter/logic";

const setupSceneName = nodecg.bundleConfig.obs?.setupSceneName ?? "Setup";
const STORAGE_KEY = "rtainjapan-layouts:setup-counter";
// この時間 動画のフレームが進まなければ、再生が止まっているとみなして概算値に追従する
const STALL_MS = 2000;
const TICK_MS = 500;
// カウンターの表示 (1920x1080 基準)
const DISPLAY = {
	x: 1555,
	y: 770,
	width: 160,
	fontSize: 44,
	color: "#4a1f1f",
	digits: 5,
} as const;

type Saved = {value: number; fingerprint: string};

const fingerprintOf = (config: CounterConfig) =>
	`${config.startTime}:${config.endTime}:${config.intervalSeconds}`;

const loadSaved = (): Saved | null => {
	try {
		const raw = window.localStorage.getItem(STORAGE_KEY);
		if (!raw) {
			return null;
		}
		const saved = JSON.parse(raw) as Partial<Saved>;
		if (
			typeof saved.value === "number" &&
			typeof saved.fingerprint === "string"
		) {
			return {value: saved.value, fingerprint: saved.fingerprint};
		}
	} catch {
		// 読めなければ概算値から始める
	}
	return null;
};

const save = (saved: Saved) => {
	try {
		window.localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
	} catch {
		// 保存できなくても表示は続ける
	}
};

/**
 * このページがプログラムに出ているか。
 * OBS のブラウザソースなら obsSourceActiveChanged イベントを優先し、
 * それ以外 (イベント未受信を含む) は obs-current-scene で判定する。
 */
const useOnAir = () => {
	const currentScene = useReplicant("obs-current-scene");
	const [obsActive, setObsActive] = useState<boolean | null>(null);

	useEffect(() => {
		const handler = (event: Event) => {
			const detail = (event as CustomEvent<{active?: boolean}>).detail;
			setObsActive(Boolean(detail?.active));
		};
		window.addEventListener("obsSourceActiveChanged", handler);
		return () => {
			window.removeEventListener("obsSourceActiveChanged", handler);
		};
	}, []);

	if (obsActive !== null) {
		return obsActive;
	}
	return Boolean(currentScene) && currentScene === setupSceneName;
};

const App = () => {
	const ref = useRef<HTMLDivElement>(null);
	useFitViewport(ref);

	const config = useReplicant("setup-counter");
	const assets = useReplicant("assets:setup-background-video");
	const onAir = useOnAir();

	const video = pickVideo(assets, config?.activeVideo);
	const markers = (video && config?.videos[video.sum]?.markers) || [];
	const videoSrc = video ? `${video.url}?sum=${video.sum}` : undefined;

	const [value, setValue] = useState<number | null>(null);

	// フレームごとのコールバックから最新の値を参照するための ref
	const valueRef = useRef<number | null>(null);
	const configRef = useRef(config);
	const markersRef = useRef(markers);
	const onAirRef = useRef(onAir);
	const prevTimeRef = useRef<number | null>(null);
	const lastFrameAtRef = useRef(0);
	useEffect(() => {
		configRef.current = config;
		markersRef.current = markers;
		onAirRef.current = onAir;
	});

	const commit = useCallback((next: number) => {
		const current = configRef.current;
		if (!current || next === valueRef.current) {
			return;
		}
		valueRef.current = next;
		setValue(next);
		save({value: next, fingerprint: fingerprintOf(current)});
	}, []);

	// 初期値: 同じ設定で保存した値があれば (概算値 + 許容幅を上限に) 引き継ぐ。
	// 期間や間隔の設定が変わったら概算値から数え直す。
	const fingerprint = config ? fingerprintOf(config) : null;
	const appliedFingerprintRef = useRef<string | null>(null);
	useEffect(() => {
		const current = configRef.current;
		if (!current || fingerprint === null) {
			return;
		}
		if (appliedFingerprintRef.current === fingerprint) {
			return;
		}
		const isFirst = appliedFingerprintRef.current === null;
		appliedFingerprintRef.current = fingerprint;
		const estimate = estimateCount(Date.now(), current);
		const saved = isFirst ? loadSaved() : null;
		const initial =
			saved && saved.fingerprint === fingerprint
				? Math.max(
						estimate,
						Math.min(saved.value, estimate + current.tolerance),
					)
				: estimate;
		valueRef.current = null;
		commit(initial);
	}, [fingerprint, commit]);

	// シーンに出ていない間・目印が無い間・再生が止まっている間は概算値に追従する
	useEffect(() => {
		const interval = setInterval(() => {
			const current = configRef.current;
			if (!current || valueRef.current === null) {
				return;
			}
			const now = Date.now();
			const playing = now - lastFrameAtRef.current < STALL_MS;
			if (onAirRef.current && markersRef.current.length > 0 && playing) {
				return;
			}
			commit(followEstimate(valueRef.current, now, current));
		}, TICK_MS);
		return () => {
			clearInterval(interval);
		};
	}, [commit]);

	// 再生位置を監視して、目印を通過したら加算する
	const videoRef = useRef<HTMLVideoElement>(null);
	useEffect(() => {
		const element = videoRef.current;
		prevTimeRef.current = null;
		if (!element || !videoSrc) {
			return;
		}
		let cancelled = false;

		const onFrame = (time: number) => {
			if (cancelled) {
				return;
			}
			const prev = prevTimeRef.current;
			prevTimeRef.current = time;
			if (prev !== null && time !== prev) {
				const now = Date.now();
				lastFrameAtRef.current = now;
				const current = configRef.current;
				if (onAirRef.current && current && valueRef.current !== null) {
					const crossed = countCrossedMarkers(
						markersRef.current,
						prev,
						time,
						element.duration,
						current.offsetMs / 1000,
					);
					let next = valueRef.current;
					for (let i = 0; i < crossed; i++) {
						next = advanceOnMarker(next, now, current);
					}
					commit(next);
				}
			}
			schedule();
		};

		const schedule = () => {
			if (cancelled) {
				return;
			}
			if (typeof element.requestVideoFrameCallback === "function") {
				element.requestVideoFrameCallback((_now, metadata) => {
					onFrame(metadata.mediaTime);
				});
			} else {
				requestAnimationFrame(() => {
					onFrame(element.currentTime);
				});
			}
		};

		schedule();
		return () => {
			cancelled = true;
		};
	}, [videoSrc, commit]);

	return (
		<div
			ref={ref}
			style={{
				position: "absolute",
				width: "1920px",
				height: "1080px",
				overflow: "hidden",
			}}
		>
			{videoSrc && (
				<video
					ref={videoRef}
					key={videoSrc}
					src={videoSrc}
					autoPlay
					loop
					muted
					playsInline
					style={{
						position: "absolute",
						inset: 0,
						width: "100%",
						height: "100%",
						objectFit: "contain",
					}}
				/>
			)}
			{value !== null && (
				<TimerText
					style={{
						position: "absolute",
						left: `${DISPLAY.x}px`,
						top: `${DISPLAY.y}px`,
						width: `${DISPLAY.width}px`,
						textAlign: "center",
						fontSize: `${DISPLAY.fontSize}px`,
						lineHeight: 1,
						color: DISPLAY.color,
						fontVariantNumeric: "tabular-nums",
					}}
				>
					{formatCount(value, DISPLAY.digits)}
				</TimerText>
			)}
		</div>
	);
};

render(<App />);
