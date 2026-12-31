/** スタジオのプリセットを、ゲームの人数に合わせた割り当てにする。extension とブラウザの両方から使う */
import type {AudioConfig, Run, Studio} from "../../nodecg/replicants";

type Preset = NonNullable<AudioConfig["decks"]>[string] | undefined;

export const presetAudio = (preset: Preset, run: Run): Studio["audio"] => ({
	runners: run.runners.map((_, i) => preset?.runners[i] ?? null),
	commentators: run.commentators.map((_, i) => preset?.commentators[i] ?? null),
	games: run.runners.map((_, i) => preset?.games[i] ?? null),
});
