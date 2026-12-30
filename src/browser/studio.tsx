import {klona as clone} from "klona/json";
import {createContext, useContext, useEffect, useState} from "react";
import {getStudios} from "../extension/lib/studios";
import type {Commentator, ReplicantMap} from "../nodecg/replicants";

/** config で設定されたスタジオの一覧 */
export const studios = getStudios(nodecg.bundleConfig);

const StudioContext = createContext<string | null>(null);

/** この中のコンポーネントは、id のスタジオの情報を表示・操作する */
export const StudioProvider = StudioContext.Provider;

export const useStudioId = () => {
	const id = useContext(StudioContext);
	if (id === null) {
		throw new Error("StudioProvider is missing");
	}
	return id;
};

/**
 * replicant のうち key の値だけを購読する。
 * audio-active は高い頻度で変わるので、key の中身が変わったときだけ再描画し、
 * 変わらない間は同じオブジェクトを返す。
 */
const useReplicantField = <
	TName extends `studio:${string}` | "audio-active",
	TKey extends keyof ReplicantMap[TName] & string,
>(
	name: TName,
	key: TKey,
) => {
	type Field = ReplicantMap[TName][TKey];
	const replicant = nodecg.Replicant(name);
	const [field, setField] = useState<Field | null>(null);

	useEffect(() => {
		const handler = (value: ReplicantMap[TName] | undefined) => {
			const next = value?.[key] ?? null;
			const json = JSON.stringify(next);
			setField((old) => (JSON.stringify(old) === json ? old : clone(next)));
		};
		replicant.on("change", handler);
		return () => {
			replicant.removeListener("change", handler);
		};
	}, [replicant, key]);

	return field;
};

/**
 * このゲームを読み込んでいるスタジオ。複数あれば config で先に書いたもの。
 * 走者の順番はこのスタジオに合わせる (extension の syncRunnerOrder と同じ選び方)。
 */
export const useStudioOfRun = (runPk: number | undefined) => {
	const [runPks, setRunPks] = useState<Record<string, number | undefined>>({});

	useEffect(() => {
		const unsubscribes = studios.map(({id}) => {
			const replicant = nodecg.Replicant(`studio:${id}`);
			const handler = (value: ReplicantMap[`studio:${string}`] | undefined) => {
				setRunPks((old) => ({...old, [id]: value?.run?.pk}));
			};
			replicant.on("change", handler);
			return () => replicant.removeListener("change", handler);
		});
		return () => unsubscribes.forEach((unsubscribe) => unsubscribe());
	}, []);

	return studios.find(({id}) => runPk !== undefined && runPks[id] === runPk);
};

export const useStudioRun = () =>
	useReplicantField(`studio:${useStudioId()}`, "run");

export const useStudioLayout = () =>
	useReplicantField(`studio:${useStudioId()}`, "layout");

export const useStudioAudio = () =>
	useReplicantField(`studio:${useStudioId()}`, "audio");

/** 走者・解説の index 番目のマイクが喋っているか */
export const useAudioActive = (
	kind: "runners" | "commentators",
	index: number,
) => useReplicantField("audio-active", useStudioId())?.[kind][index] ?? false;

/** 走者 index のゲーム音が配信 Main に乗っているか (on-air) */
export const useGameOnAir = (index: number) =>
	useReplicantField("audio-active", useStudioId())?.games[index] ?? false;

export const useCommentators = () =>
	(useStudioRun()?.commentators ?? []).filter(
		(commentator): commentator is Commentator => Boolean(commentator?.name),
	);
