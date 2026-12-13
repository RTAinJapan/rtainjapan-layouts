import OBSWebSocket, {EventSubscription} from "obs-websocket-js";

import type {NodeCG} from "./nodecg";

const obs = new OBSWebSocket();

// OBS が応答しないまま待ち続けないための上限
const REQUEST_TIMEOUT_MS = 2000;

const withTimeout = <T>(request: Promise<T>, what: string): Promise<T> =>
	new Promise<T>((resolve, reject) => {
		const timer = setTimeout(
			() => reject(new Error(`${what}: OBS から応答がありません`)),
			REQUEST_TIMEOUT_MS,
		);
		request.then(
			(value) => {
				clearTimeout(timer);
				resolve(value);
			},
			(error: unknown) => {
				clearTimeout(timer);
				reject(error instanceof Error ? error : new Error(String(error)));
			},
		);
	});

export type ObsTransition = {
	name: string;
	/** 設定された時間 (ms)。カットやスティンガーのように時間を設定できないものは null */
	durationMs: number | null;
	/** スティンガーか。映像の長さを設定から知ることができず、終わりは通知で知る */
	stinger: boolean;
	/** スティンガーで、始まってから画面が切り替わるまでの時間 (ms)。分からなければ null */
	cutPointMs: number | null;
	/** 始まってから映像が終わるまでの実測時間 (ms)。まだ測っていなければ null */
	measuredTotalMs: number | null;
};

export type ObsController = {
	isConnected: () => boolean;
	/**
	 * そのシーンへ切り替えるときに使われるトランジション。シーンにトランジションの
	 * 上書きが設定されていればそれ、なければ OBS で選ばれているもの
	 */
	getTransition: (sceneName: string) => Promise<ObsTransition>;
	/** そのシーンへ切り替えるときだけ使うトランジションを設定する (トランジションの上書き) */
	setSceneTransitionOverride: (
		sceneName: string,
		transitionName: string,
		durationMs: number,
	) => Promise<void>;
	/** シーンに設定されているトランジションの上書き。なければ null */
	getSceneTransitionOverride: (
		sceneName: string,
	) => Promise<{name: string; durationMs: number | null} | null>;
	/** シーンのトランジションの上書きを外す */
	clearSceneTransitionOverride: (sceneName: string) => Promise<void>;
	/** プログラムのシーンを切り替える。OBS で選ばれているトランジションが使われる */
	setProgramScene: (sceneName: string) => Promise<void>;
	/** シーンの中のソースを表示 / 非表示にする */
	setSceneItemEnabled: (
		sceneName: string,
		sourceName: string,
		enabled: boolean,
	) => Promise<void>;
	/**
	 * 次にトランジションの映像が終わる (スティンガーが画面から消える) まで待つ。
	 * timeoutMs たっても終わらなければ、そこで待つのをやめる。
	 */
	waitForTransitionVideoEnd: (timeoutMs: number) => Promise<void>;
};

// スティンガーの切替点 (transition_point) の単位。0 = 時間 (ms)、1 = フレーム
const STINGER_POINT_TIME = 0;
// 実測値として覚える上限。これより長いものは測り損ねとみなす
const MAX_MEASURED_MS = 30_000;

export const setupObs = (nodecg: NodeCG): ObsController | null => {
	const {obs: obsConfig} = nodecg.bundleConfig;
	const logger = new nodecg.Logger("obs");
	const currentSceneRep = nodecg.Replicant("obs-current-scene");
	const transitionDurationsRep = nodecg.Replicant("obs-transition-durations");

	if (!obsConfig) {
		logger.warn("OBS setting is empty");
		return null;
	}

	// 自動録画 (接続時に録画開始 / 録画停止時に再開 / nextRun で停止) を使うか。
	// 既定はオフ。使う場合は config の obs.autoRecord を true にする。
	const autoRecord = obsConfig.autoRecord ?? false;

	let connected = false;
	let attemptingToConnect = false;
	const connect = async (emitError = true) => {
		if (attemptingToConnect || connected) {
			return;
		}
		attemptingToConnect = true;
		try {
			await obs.connect(obsConfig.address, obsConfig.password, {
				eventSubscriptions:
					EventSubscription.Outputs |
					EventSubscription.Scenes |
					EventSubscription.Transitions,
			});
		} catch (error: unknown) {
			if (emitError) {
				logger.error("Failed to connect:", error);
			}
		} finally {
			attemptingToConnect = false;
		}
	};
	const startRecording = async () => {
		try {
			await obs.call("StartRecord");
			logger.info("Started recording");
		} catch (error: unknown) {
			logger.error("Failed to start recording:", error);
		}
	};
	const stopRecording = async () => {
		try {
			await obs.call("StopRecord");
			logger.info("Stopped recording");
		} catch (error: unknown) {
			logger.error("Failed to stop recording:", error);
		}
	};

	nodecg.listenFor("nextRun", () => {
		if (autoRecord) {
			void stopRecording();
		}
	});

	obs.on("ConnectionOpened", () => {
		logger.info(`Connected: ${obsConfig.address}`);
	});
	obs.on("Identified", async () => {
		connected = true;
		if (autoRecord) {
			const {outputActive} = await obs.call("GetRecordStatus");
			if (!outputActive) {
				await startRecording();
			}
		}
		try {
			const {sceneName} = await obs.call("GetCurrentProgramScene");
			currentSceneRep.value = sceneName;
		} catch (error: unknown) {
			logger.error("Failed to get current program scene:", error);
		}
	});
	obs.on("CurrentProgramSceneChanged", (data) => {
		currentSceneRep.value = data.sceneName;
	});
	// トランジションが始まってから映像が終わるまでを測って覚える。
	// スティンガーの長さは OBS に問い合わせても分からないため。
	let transitionStarted: {name: string; at: number} | null = null;
	const videoEndWaiters = new Set<() => void>();
	obs.on("SceneTransitionStarted", (data) => {
		transitionStarted = {name: data.transitionName, at: Date.now()};
	});
	obs.on("SceneTransitionVideoEnded", (data) => {
		if (transitionStarted?.name === data.transitionName) {
			const measured = Date.now() - transitionStarted.at;
			if (measured <= MAX_MEASURED_MS) {
				transitionDurationsRep.value = {
					...transitionDurationsRep.value,
					[data.transitionName]: measured,
				};
			}
		}
		transitionStarted = null;
		for (const resolve of [...videoEndWaiters]) resolve();
	});
	obs.on("RecordStateChanged", (data) => {
		if (autoRecord && data.outputState === "OBS_WEBSOCKET_OUTPUT_STOPPED") {
			void startRecording();
		}
	});
	obs.on("ConnectionClosed", () => {
		if (connected) {
			logger.info(`Disconnected`);
		}
		connected = false;
		// 切断中はプログラムシーンが不明なので空にする (Setup と誤判定しないため)。
		currentSceneRep.value = "";
	});

	void connect();

	// 接続が切れているときだけ再接続を試みる。
	// (接続済みなのに再接続するとシーン追跡が不安定になり、ログも溢れる)
	setInterval(() => {
		if (!connected) {
			void connect(false);
		}
	}, 1000);

	return {
		isConnected: () => connected,
		getTransition: async (sceneName) => {
			const t = await withTimeout(
				obs.call("GetCurrentSceneTransition"),
				"GetCurrentSceneTransition",
			);
			// 型定義では number だが、時間を設定できないトランジションでは null が返る
			const durationMs = (t.transitionDuration as number | null) ?? null;
			const settings = (t.transitionSettings ?? {}) as Record<string, unknown>;
			const point = settings["transition_point"];
			const pointType = settings["tp_type"] ?? STINGER_POINT_TIME;
			const stinger = t.transitionKind === "obs_stinger_transition";
			const current: ObsTransition = {
				name: t.transitionName,
				durationMs,
				stinger,
				cutPointMs:
					stinger &&
					pointType === STINGER_POINT_TIME &&
					typeof point === "number"
						? point
						: null,
				measuredTotalMs:
					transitionDurationsRep.value?.[t.transitionName] ?? null,
			};

			// シーンにトランジションの上書きがあれば、切替にはそちらが使われる。
			// 上書きがなければ名前も時間も null が返る (型定義では string / number)
			const override = (await withTimeout(
				obs.call("GetSceneSceneTransitionOverride", {sceneName}),
				"GetSceneSceneTransitionOverride",
			)) as {transitionName: string | null; transitionDuration: number | null};
			if (!override.transitionName) return current;
			const overrideMs = override.transitionDuration ?? current.durationMs;
			if (override.transitionName === current.name) {
				return current.durationMs === null
					? current
					: {...current, durationMs: overrideMs};
			}
			const {transitions} = await withTimeout(
				obs.call("GetSceneTransitionList"),
				"GetSceneTransitionList",
			);
			const entry = transitions.find(
				(tr) => tr["transitionName"] === override.transitionName,
			);
			return {
				name: override.transitionName,
				durationMs: entry?.["transitionFixed"] === true ? null : overrideMs,
				stinger: entry?.["transitionKind"] === "obs_stinger_transition",
				// 上書きに使うスティンガーの設定は取得できない。長さは実測値に頼る
				cutPointMs: null,
				measuredTotalMs:
					transitionDurationsRep.value?.[override.transitionName] ?? null,
			};
		},
		setSceneTransitionOverride: async (
			sceneName,
			transitionName,
			durationMs,
		) => {
			await withTimeout(
				obs.call("SetSceneSceneTransitionOverride", {
					sceneName,
					transitionName,
					transitionDuration: durationMs,
				}),
				"SetSceneSceneTransitionOverride",
			);
		},
		getSceneTransitionOverride: async (sceneName) => {
			// 上書きがなければ名前も時間も null が返る (型定義では string / number)
			const override = (await withTimeout(
				obs.call("GetSceneSceneTransitionOverride", {sceneName}),
				"GetSceneSceneTransitionOverride",
			)) as {transitionName: string | null; transitionDuration: number | null};
			return override.transitionName
				? {
						name: override.transitionName,
						durationMs: override.transitionDuration,
					}
				: null;
		},
		clearSceneTransitionOverride: async (sceneName) => {
			// 名前と時間に null を送ると上書きが外れる。型定義は null を許していないので
			// 型を合わせて渡す (送る値は null のまま)
			const request = {
				sceneName,
				transitionName: null,
				transitionDuration: null,
			} as unknown as {sceneName: string};
			await withTimeout(
				obs.call("SetSceneSceneTransitionOverride", request),
				"SetSceneSceneTransitionOverride",
			);
		},
		setProgramScene: async (sceneName) => {
			await withTimeout(
				obs.call("SetCurrentProgramScene", {sceneName}),
				"SetCurrentProgramScene",
			);
		},
		setSceneItemEnabled: async (sceneName, sourceName, enabled) => {
			const {sceneItemId} = await withTimeout(
				obs.call("GetSceneItemId", {sceneName, sourceName}),
				"GetSceneItemId",
			);
			await withTimeout(
				obs.call("SetSceneItemEnabled", {
					sceneName,
					sceneItemId,
					sceneItemEnabled: enabled,
				}),
				"SetSceneItemEnabled",
			);
		},
		waitForTransitionVideoEnd: (timeoutMs) =>
			new Promise<void>((resolve) => {
				const done = () => {
					clearTimeout(timer);
					videoEndWaiters.delete(done);
					resolve();
				};
				const timer = setTimeout(done, timeoutMs);
				videoEndWaiters.add(done);
			}),
	};
};
