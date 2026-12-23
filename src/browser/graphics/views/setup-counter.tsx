// 背景動画とカウンター付きのセットアップ画面 (次のゲームなどは break.html と同じ表示から始める)。
//
// OBS ではセットアップシーンの背景のメディアソースと break.html の代わりに、
// このページだけをブラウザソースとして置く。
// 使わないときは break.html と背景のメディアソースに戻すだけでよく、
// 他のグラフィックやサーバー側には影響しない。

import "modern-normalize/modern-normalize.css";
import "../styles/google-fonts.css";

import gsap, {Power2} from "gsap";
import moment from "moment";
import {
	type CSSProperties,
	Fragment,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";
import {render} from "../../render.js";
import {useReplicant} from "../../use-replicant";
import {Run} from "../../../nodecg/replicants";
import {useFitViewport} from "../components/lib/use-fit-viewport";
import {BoldText, ThinText} from "../components/lib/text";
import {useCurrentRun, useEnding, useSchedule} from "../components/lib/hooks";
import {newlineString} from "../components/lib/util";
import {EventLogo} from "../components/event-logo";
import {DonationMessage} from "../components/donation-message";
import {Music} from "../components/music";
import {FanArtTweet} from "../components/fan-art-tweet.js";
import nextGameBar from "../images/next_line.svg";
import nextGameSpacer from "../images/next_spacer.svg";
import setupShade from "../images/setup_shade.svg";
import {setup} from "../styles/colors";
import {
	advanceOnMarker,
	countCrossedMarkers,
	estimateCount,
	followEstimate,
	pickVideo,
	type CounterConfig,
} from "../components/setup-counter/logic";

const setupSceneName = nodecg.bundleConfig.obs?.setupSceneName ?? "Setup";
const STORAGE_KEY = "rtainjapan-layouts:setup-counter";
// この時間 動画のフレームが進まなければ、再生が止まっているとみなして概算値に追従する
const STALL_MS = 2000;
const TICK_MS = 500;
// カウンターの見た目。位置・サイズ・傾き・色・フォントはここだけで変える。
// 位置はページ左上基準。背景動画は 1920x1080 のまま上端に合わせて置き、下 50px (オムニバーの下) は切る。
const COUNTER_STYLE: CSSProperties = {
	position: "absolute",
	// 回転前のボックス。この中で数字を縦横中央に置き、ボックスの中心を軸に回転する
	left: "1679px",
	top: "524px",
	width: "130px",
	height: "60px",
	display: "grid",
	placeContent: "center",
	transform: "rotate(6deg)",
	lineHeight: 1,
	whiteSpace: "nowrap",
	fontFamily: "'Gaegu', sans-serif",
	fontWeight: 700,
	fontSize: "46px",
	letterSpacing: "-0.05em",
	// 末尾の文字にも付く字間の分だけ右に寄るのを打ち消す (letterSpacing と同じ値にする)
	textIndent: "-0.05em",
	color: "#5c2833",
};

type Saved = {value: number; fingerprint: string};

const fingerprintOf = (config: CounterConfig) =>
	`${config.startTime}:${config.intervalSeconds}`;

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

const Spacer = () => <img src={nextGameSpacer} width={50} height={60}></img>;

const Upcoming = () => {
	const currentRun = useCurrentRun();
	const schedule = useSchedule();
	const ending = useEnding();

	// 閉幕表示中 (最後のゲームの次) は「次のゲーム」表示をまるごと消す (#768)。
	if (!currentRun || !schedule || ending) {
		return null;
	}

	const currrentRunIndex = currentRun.index;

	const nextRun = currentRun;
	const upcomingRuns = schedule?.slice(
		currrentRunIndex + 1,
		currrentRunIndex + 3,
	);

	let now = moment();
	now.add(nextRun.setupDuration);
	now.add(nextRun.runDuration);
	const calcStartTime = (run: Run) => {
		const startTime = now.format("HH:mm");
		now.add(run.setupDuration);
		now.add(run.runDuration);
		return startTime;
	};

	return (
		<div
			style={{
				position: "absolute",
				left: "100px",
				top: "230px",
				display: "grid",
				gridTemplateRows: "30px 10px 100px repeat(auto-fill, 60px 30px)",
				alignContent: "start",
				justifyContent: "stretch",
				alignItems: "center",
				textShadow: "0 0 10px rgb(0,0,0)",
			}}
		>
			<BoldText style={{fontSize: "24px"}}>次のゲーム</BoldText>
			<div>{/* empty */}</div>
			<div
				style={{
					display: "grid",
					gridTemplateColumns: "50px 1fr",
					gridTemplateAreas: "70px 30px",
					alignItems: "center",
				}}
			>
				<img
					src={nextGameBar}
					style={{gridRow: "1 / 3", gridColumn: "1 / 2"}}
				></img>
				<BoldText
					style={{fontSize: "40px", gridRow: "1 / 2", gridColumn: "2 / 3"}}
				>
					{newlineString(nextRun.title)}
				</BoldText>
				<ThinText
					style={{fontSize: "22px", gridRow: "2 / 3", gridColumn: "2 / 3"}}
				>
					{/* カテゴリ名は文字が小さいので改行はしない */}
					{nextRun.category?.replace(/\\n/g, "")} - Runner:{" "}
					{nextRun.runners.map((r) => r.name).join(", ")}
				</ThinText>
			</div>
			<Spacer></Spacer>
			{upcomingRuns.map((run) => {
				return (
					<Fragment key={run.pk}>
						<div
							style={{
								fontSize: "22px",
								display: "grid",
								gridTemplateColumns: "100px 1fr",
							}}
						>
							<ThinText>{calcStartTime(run)} ~</ThinText>
							<ThinText>
								{/* Trackerの段階で改行文字を入れてもいいようにしておく */}
								{run.title.replace(/\\n/g, "")} -{" "}
								{run.category?.replace(/\\n/g, "")}
							</ThinText>
						</div>
						<Spacer></Spacer>
					</Fragment>
				);
			})}
		</div>
	);
};

const Camera = () => {
	return (
		<div
			style={{
				width: "528px",
				height: "328px",
				position: "absolute",
				left: "30px",
				top: "672px",
				borderStyle: "solid",
				borderWidth: "4px",
				borderRadius: "0",
				placeSelf: "stretch",
				display: "grid",
				placeContent: "stretch",
				placeItems: "stretch",
			}}
		></div>
	);
};

/** 背景左側の影 */
const GradientOverlay = () => {
	return (
		<img
			src={setupShade}
			style={{
				position: "absolute",
				width: "800px",
				height: "1080px",
				overflow: "hidden",
			}}
		></img>
	);
};

const PopupContainer = () => {
	const donationRef = useRef(null);
	const fanArtRef = useRef(null);

	const transitionDonationTimeline = useCallback(() => {
		const tl = gsap.timeline();
		tl.to(donationRef.current, {
			opacity: 1,
			duration: 0.6,
			ease: Power2.easeOut,
		});
		tl.to(
			donationRef.current,
			{
				opacity: 0,
				duration: 0.6,
				ease: Power2.easeOut,
			},
			"+=20",
		);
		return tl;
	}, []);

	const transitionFanArtTimeline = useCallback(() => {
		const tl = gsap.timeline();
		tl.to(fanArtRef.current, {
			opacity: 1,
			duration: 1,
			ease: Power2.easeOut,
		});
		tl.to(
			fanArtRef.current,
			{
				opacity: 0,
				duration: 1,
				ease: Power2.easeOut,
			},
			"+=20",
		);
		return tl;
	}, []);

	return (
		<div
			style={{
				position: "absolute",
				top: "80px",
				left: "1340px",
				width: "480px",
				display: "grid",
			}}
		>
			<div
				ref={donationRef}
				style={{
					position: "absolute",
					padding: "0px 30px",
					borderColor: setup.frameBorder,
					borderRadius: "20px",
					background: setup.frameBg,
					willChange: "transform",
					opacity: 0,
				}}
			>
				<DonationMessage
					setup
					onShow={transitionDonationTimeline}
				></DonationMessage>
			</div>
			<div
				ref={fanArtRef}
				style={{
					position: "absolute",
					padding: "0px 30px",
					borderColor: setup.frameBorder,
					borderRadius: "20px",
					background: setup.frameBg,
					willChange: "transform",
					opacity: 0,
				}}
			>
				<FanArtTweet onShow={transitionFanArtTimeline} />
			</div>
		</div>
	);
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
	const markers = config?.markers ?? [];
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
	// 開始日時や間隔の設定が変わったら概算値から数え直す。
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
					const crossed = countCrossedMarkers(markersRef.current, prev, time);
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
				height: "1030px",
				overflow: "hidden",
				color: setup.text,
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
						left: 0,
						top: 0,
						width: "1920px",
						height: "1080px",
						objectFit: "contain",
					}}
				/>
			)}
			{/* 寄付・ファンアートの表示と重なる位置なので、それらより下に置く */}
			{value !== null && <div style={COUNTER_STYLE}>{value}</div>}
			<GradientOverlay></GradientOverlay>
			<EventLogo
				style={{position: "absolute", left: "15px", top: "15px"}}
			></EventLogo>
			<Upcoming></Upcoming>
			<Camera></Camera>
			<Music></Music>
			<PopupContainer></PopupContainer>
		</div>
	);
};

render(<App />);
