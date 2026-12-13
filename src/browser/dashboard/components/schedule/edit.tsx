import FormControl from "@mui/material/FormControl";
import FormLabel from "@mui/material/FormLabel";
import Button from "@mui/material/Button";
import IconButton from "@mui/material/IconButton";
import Modal from "@mui/material/Modal";
import Paper from "@mui/material/Paper";
import TextField from "@mui/material/TextField";
import TypoGraphy from "@mui/material/Typography";
import React, {FC, useCallback, useEffect, useState} from "react";
import {createTheme, styled, ThemeProvider} from "@mui/material/styles";
import {Commentator, Run, Runner} from "../../../../nodecg/replicants";
import {useReplicant} from "../../../use-replicant";
import MuiSwitch from "@mui/material/Switch";
import VideocamIcon from "@mui/icons-material/Videocam";
import VideocamOffIcon from "@mui/icons-material/VideocamOff";
import IconUp from "@mui/icons-material/KeyboardArrowUp";
import IconDown from "@mui/icons-material/KeyboardArrowDown";
import {cloneDeep} from "lodash";
import {
	STRIP_COUNTS,
	STRIP_TYPES,
	parseStrip,
} from "../../../../extension/lib/strip";

const Container = styled("div")({
	position: "absolute",
	overflow: "auto",
	top: "50%",
	left: "50%",
	transform: "translate(-50%, -50%)",
	backgroundColor: "white",
	boxSizing: "border-box",
	// 幅を決めないと画面の半分までしか広がらず、名前の欄が潰れる
	width: "min(1200px, 96vw)",
	maxHeight: "96vh",
	padding: "16px",
	display: "grid",
	gridAutoFlow: "row",
	gap: "8px",
});

const RunnerRow = styled("div")({
	display: "grid",
	gridAutoFlow: "column",
	gap: "8px",
});

// 走者・解説で列幅を揃えるための共通グリッド列定義。
// 列: 名前 / Twitch / Twitter / YouTube (4×等幅) / カメラ / 並べ替え / マイク / ゲーム音
// 並べ替えは人物情報側の操作なのでオーディオ列の左に置く。
// 解説行はカメラ・ゲーム音ch のセルを空 div で埋めて縦位置を揃える。
const PERSON_GRID_COLUMNS = "repeat(4, minmax(0, 1fr)) 120px 44px 215px 215px";

// 走者=青枠 / 解説=緑枠の枠線色 (パステル寄りの淡い色)
const ACCENT_RUNNER = "#90caf9";
const ACCENT_COMMENTATOR = "#a5d6a7";

// 各人の情報を Paper で囲って 1 行の塊を明確にする。accent で枠色を出し分ける。
const PersonRow = styled(Paper, {
	shouldForwardProp: (prop) => prop !== "accent",
})<{accent: string}>(({accent}) => ({
	display: "grid",
	gridTemplateColumns: PERSON_GRID_COLUMNS,
	gap: "8px",
	alignItems: "center",
	padding: "8px",
	border: `2px solid ${accent}`,
	borderRadius: "8px",
	boxShadow: "none",
}));

const Switch: React.FC<{defaultValue: boolean; onChange: Function}> = (
	props,
) => {
	const [enable, setEnable] = React.useState(props.defaultValue);
	return (
		<MuiSwitch
			color='primary'
			checked={enable}
			onChange={() => {
				setEnable((enable) => !enable);
				props.onChange();
			}}
		/>
	);
};

interface Props {
	edit: "current" | "next" | undefined;
	defaultValue: Run;
	onFinish(): void;
}

const theme = createTheme({
	components: {
		MuiTextField: {
			defaultProps: {
				variant: "filled",
			},
		},
		MuiIconButton: {
			defaultProps: {
				size: "small",
			},
		},
		MuiButton: {
			defaultProps: {
				variant: "contained",
			},
		},
	},
});

const assignmentRep = nodecg.Replicant("audio-assignment");

// 値は `ch/25` `aux/1` のようなストリップ。null は未割当
type Strip = string | null;
type AudioSlot = {
	deck: "A" | "B" | null;
	runners: Strip[];
	commentators: Strip[];
	games: Strip[];
};
const emptySlot = (): AudioSlot => ({
	deck: null,
	runners: [],
	commentators: [],
	games: [],
});

// ---- チャンネルを名前で選ぶための一覧 ----
//
// 走者や解説のマイク・ゲーム音は、WING のストリップ (チャンネル ch 1..40 と aux 1..8。
// リモートのゲーム音は aux にまとめてある) で割り当てる。番号だけでは分かりにくいので、
// 卓に表示されている名前 (audio-channel-names。extension が WING から読み取る) を使い、
// 種類ごとにまとめた一覧から選べるようにする。
//
// 種類は名前の先頭で見分ける (HS A1 / MIC A5 / REMOTE MIC A1 / GAME A1 / REMOTE A1 の
// ような名前を想定)。見分けられない名前や、名前のないストリップは「その他」に入り、
// マイクとゲーム音のどちらの一覧からも選べる。

// 一覧に出すストリップ。ch 1..40、aux 1..8 の順
const ASSIGNABLE_STRIPS = STRIP_TYPES.flatMap((type) =>
	Array.from({length: STRIP_COUNTS[type]}, (_, i) => `${type}/${i + 1}`),
);

type ChannelKind = "mic" | "game";
const CHANNEL_GROUPS: Array<{kind: ChannelKind; label: string; test: RegExp}> =
	[
		{
			kind: "mic",
			label: "リモートのマイク",
			test: /^REMOTE[\s_-]*MIC(?![a-z])/i,
		},
		{kind: "mic", label: "ヘッドセット", test: /^HS(?![a-z])/i},
		{kind: "mic", label: "手持ちマイク", test: /^MIC(?![a-z])/i},
		{kind: "game", label: "ゲーム音", test: /^GAME(?![a-z])/i},
		{kind: "game", label: "リモートのゲーム音", test: /^REMOTE(?![a-z])/i},
	];
// 一覧に出す順番
const GROUP_ORDER: Record<ChannelKind, string[]> = {
	mic: ["ヘッドセット", "手持ちマイク", "リモートのマイク"],
	game: ["ゲーム音", "リモートのゲーム音"],
};
const OTHER_GROUP = "その他";

// 名前から、そのチャンネルの種類 (一覧のどのまとまりに入れるか) を決める
const groupOfChannel = (name: string) =>
	CHANNEL_GROUPS.find((g) => g.test.test(name)) ?? null;

// `HS A3 (ch 3)` のような表示。名前がなければ `ch 37`
const stripLabel = (strip: string, name: string | undefined) => {
	const ref = parseStrip(strip);
	const where = ref ? `${ref.type} ${ref.index}` : strip;
	return name ? `${name} (${where})` : where;
};

// マイクまたはゲーム音のストリップを、名前の一覧から選ぶ。
// usedBy は、そのストリップをいま使っているほかの人 (選ぶと入れ替わる)
const AudioChannelSelect: FC<{
	label: string;
	kind: ChannelKind;
	value: Strip;
	names: Record<string, string>;
	usedBy: Map<string, string>;
	onValue: (strip: Strip) => void;
}> = ({label, kind, value, names, usedBy, onValue}) => {
	const groups = new Map<string, string[]>();
	for (const strip of ASSIGNABLE_STRIPS) {
		const group = groupOfChannel(names[strip] ?? "");
		// もう一方の種類だと分かっているストリップは出さない
		if (group && group.kind !== kind) continue;
		const key = group?.label ?? OTHER_GROUP;
		groups.set(key, [...(groups.get(key) ?? []), strip]);
	}
	const option = (strip: string) => {
		const user = usedBy.get(strip);
		return (
			<option key={strip} value={strip}>
				{stripLabel(strip, names[strip])}
				{user ? ` ・${user} と入れ替え` : ""}
			</option>
		);
	};
	const listed = [...groups.values()].flat();

	return (
		<TextField
			select
			label={label}
			size='small'
			fullWidth
			value={value ?? ""}
			slotProps={{select: {native: true}, inputLabel: {shrink: true}}}
			onChange={(e) => onValue(e.target.value || null)}
		>
			<option value=''>未割当</option>
			{/* 一覧にないストリップが入っていたら、そのまま選べるようにする */}
			{value !== null && !listed.includes(value) && option(value)}
			{[...GROUP_ORDER[kind], OTHER_GROUP].map((group) => {
				const chs = groups.get(group);
				return chs ? (
					<optgroup key={group} label={group}>
						{chs.map(option)}
					</optgroup>
				) : null;
			})}
		</TextField>
	);
};

// audio-assignment の current/next スロットを読み書きするフック。
// 走者/解説の行に統合された ch 入力と、上部の卓セレクターから共有する。
const useAudioSlot = (edit: "current" | "next" | undefined) => {
	const config = useReplicant("audio-config");
	const decks = config?.decks;
	const assignment = useReplicant("audio-assignment");
	const slot = edit ? assignment?.[edit] : undefined;
	const writeSlot = (patch: Partial<AudioSlot>) => {
		if (!edit) return;
		const cur = assignment ?? {};
		const base = cur[edit] ?? emptySlot();
		assignmentRep.value = {...cur, [edit]: {...base, ...patch}};
	};
	return {decks, slot, writeSlot};
};

export const EditRun: FC<Props> = ({edit, defaultValue, onFinish}) => {
	const [run, setRun] = useState(() => cloneDeep(defaultValue));

	const updateRunnerInfo = <T extends keyof Runner>(
		updatingIndex: number,
		key: T,
		value: Runner[T] | ((old: Runner[T]) => Runner[T]),
	) => {
		setRun((run) => {
			const oldRunner = run.runners[updatingIndex];
			if (!oldRunner) {
				return run;
			}
			const newRunner = {...oldRunner};
			newRunner[key] =
				typeof value === "function" ? value(oldRunner[key]) : value;
			const newRunners = [...run.runners];
			newRunners[updatingIndex] = newRunner;
			return {...run, runners: newRunners};
		});
	};

	const updateCommentatorInfo = <T extends keyof Commentator>(
		updatingIndex: number,
		key: T,
		value: Commentator[T],
	) => {
		setRun((run) => {
			if (updatingIndex !== 0 && updatingIndex !== 1) {
				return run;
			}
			const oldOne = run.commentators[updatingIndex] ?? {name: ""};
			const newOne = {...oldOne} satisfies Commentator;
			newOne[key] = value;
			const newOnes: [Commentator | null, Commentator | null] = [
				run.commentators[0],
				run.commentators[1],
			];
			newOnes[updatingIndex] = newOne;
			return {...run, commentators: newOnes};
		});
	};

	const swapRunner = useCallback((index1: number, index2: number) => {
		setRun((run) => {
			const newRunners = [...run.runners];
			const runner1 = newRunners[index1];
			const runner2 = newRunners[index2];
			if (runner1 && runner2) {
				newRunners[index1] = runner2;
				newRunners[index2] = runner1;
			}
			return {...run, runners: newRunners};
		});
	}, []);

	const swapCommentator = useCallback((index1: number, index2: number) => {
		setRun((run) => {
			const cs: [Commentator | null, Commentator | null] = [
				run.commentators[0],
				run.commentators[1],
			];
			if (index1 >= 0 && index1 < 2 && index2 >= 0 && index2 < 2) {
				const tmp = cs[index1] ?? null;
				cs[index1] = cs[index2] ?? null;
				cs[index2] = tmp;
			}
			return {...run, commentators: cs};
		});
	}, []);

	const updateClicked = useCallback(async () => {
		if (run) {
			await nodecg.sendMessage("modifyRun", run);
			onFinish();
		}
	}, [run, onFinish]);

	useEffect(() => {
		if (edit) {
			setRun(cloneDeep(defaultValue));
		}
	}, [edit, defaultValue]);

	// --- オーディオ (WING ch) 割り当て。各人の行に統合して表示する ---
	const {
		decks: audioDecks,
		slot: audioSlot,
		writeSlot: writeAudioSlot,
	} = useAudioSlot(edit);

	const applyAudioDeck = (d: "A" | "B" | "") => {
		if (d === "") {
			writeAudioSlot({deck: null});
			return;
		}
		const tmpl = audioDecks?.[d] ?? {runners: [], commentators: [], games: []};
		writeAudioSlot({
			deck: d,
			runners: run.runners.map((_, i) => tmpl.runners?.[i] ?? null),
			games: run.runners.map((_, i) => tmpl.games?.[i] ?? null),
			commentators: run.commentators.map(
				(_, i) => tmpl.commentators?.[i] ?? null,
			),
		});
	};

	const channelNames = useReplicant("audio-channel-names") ?? {};

	// いまの割り当て。長さは走者・解説の人数に合わせ、足りない分は未割当 (null) で埋める
	const audioChannels = () => {
		const fill = (arr: Strip[] | undefined, length: number) =>
			Array.from({length}, (_, i) => arr?.[i] ?? null);
		return {
			runners: fill(audioSlot?.runners, run.runners.length),
			commentators: fill(audioSlot?.commentators, run.commentators.length),
			games: fill(audioSlot?.games, run.runners.length),
		};
	};

	const personLabel = (kind: "runners" | "commentators", idx: number) => {
		const name =
			kind === "runners" ? run.runners[idx]?.name : run.commentators[idx]?.name;
		return `${kind === "runners" ? "走者" : "解説"}${idx + 1}${name ? ` ${name}` : ""}`;
	};

	// ストリップを割り当てる。選んだストリップをほかの人が使っていたら、その人には
	// 自分が使っていたストリップを渡す (入れ替える)。席を入れ替えたときに、
	// 同じマイクが 2 人に付いたままにならないようにするため
	const setAudioCh = (
		kind: "runners" | "commentators" | "games",
		idx: number,
		value: Strip,
	) => {
		const next = audioChannels();
		const previous = next[kind][idx] ?? null;
		if (value !== null) {
			// マイクは走者と解説をまたいで、ゲーム音は走者の中で探す
			const pools =
				kind === "games"
					? (["games"] as const)
					: (["runners", "commentators"] as const);
			for (const pool of pools) {
				next[pool].forEach((ch, i) => {
					if (ch === value && !(pool === kind && i === idx)) {
						next[pool][i] = previous;
					}
				});
			}
		}
		next[kind][idx] = value;
		writeAudioSlot(next);
	};

	// そのストリップをいま使っている、自分以外の人
	const usedBy = (kind: "runners" | "commentators" | "games", idx: number) => {
		const current = audioChannels();
		const users = new Map<string, string>();
		const pools =
			kind === "games"
				? (["games"] as const)
				: (["runners", "commentators"] as const);
		for (const pool of pools) {
			current[pool].forEach((ch, i) => {
				if (ch === null || (pool === kind && i === idx)) return;
				users.set(ch, personLabel(pool === "games" ? "runners" : pool, i));
			});
		}
		return users;
	};

	const audioChField = (
		kind: "runners" | "commentators" | "games",
		idx: number,
	) => (
		<AudioChannelSelect
			label={kind === "games" ? "ゲーム音" : "マイク"}
			kind={kind === "games" ? "game" : "mic"}
			value={audioChannels()[kind][idx] ?? null}
			names={channelNames}
			usedBy={usedBy(kind, idx)}
			onValue={(strip) => setAudioCh(kind, idx, strip)}
		/>
	);

	return (
		<ThemeProvider theme={theme}>
			<Modal open={Boolean(edit)}>
				<Container>
					<RunnerRow>
						<TextField
							value={run.title}
							label='タイトル'
							onChange={({currentTarget: {value}}) => {
								setRun((run) => (run ? {...run, title: value} : run));
							}}
						/>
						<TextField
							value={run.category}
							label='カテゴリ'
							onChange={({currentTarget: {value}}) => {
								setRun((run) => (run ? {...run, category: value} : run));
							}}
						/>
					</RunnerRow>
					<RunnerRow>
						<TextField
							value={run.runDuration}
							label='予定タイム'
							onChange={({currentTarget: {value}}) => {
								setRun((run) => (run ? {...run, runDuration: value} : run));
							}}
						/>
						<TextField
							value={run.platform}
							label='機種'
							onChange={({currentTarget: {value}}) => {
								setRun((run) => (run ? {...run, platform: value} : run));
							}}
						/>
						<TextField
							value={run.releaseYear}
							label='発売年'
							onChange={({currentTarget: {value}}) => {
								setRun((run) =>
									run ? {...run, releaseYear: parseInt(value)} : run,
								);
							}}
						/>
					</RunnerRow>
					{/* オーディオ卓選択。ドロップダウンの左端をマイク ch 列に揃える。
					    (Paper の枠 2px + padding 8px = 10px ぶん左右に padding を入れて
					    各行の内側グリッドと列位置を一致させる) */}
					{edit && (
						<div
							style={{
								display: "grid",
								gridTemplateColumns: PERSON_GRID_COLUMNS,
								gap: 8,
								alignItems: "center",
								padding: "0 10px",
								boxSizing: "border-box",
							}}
						>
							<div
								style={{
									gridColumn: "1 / 7",
									display: "flex",
									justifyContent: "flex-end",
									alignItems: "center",
									gap: 8,
								}}
							>
								<TypoGraphy variant='body2'>卓プリセット:</TypoGraphy>
							</div>
							<select
								value={audioSlot?.deck ?? ""}
								style={{gridColumn: "7 / 8", width: "100%"}}
								onChange={(e) =>
									applyAudioDeck(e.currentTarget.value as "A" | "B" | "")
								}
							>
								<option value=''>（未選択）</option>
								<option value='A'>A卓</option>
								<option value='B'>B卓</option>
							</select>
						</div>
					)}
					{run.runners.map((runner, index) => {
						return (
							<PersonRow key={runner.pk} accent={ACCENT_RUNNER} elevation={0}>
								<TextField
									label={`走者${index + 1} 名前`}
									value={runner.name}
									onChange={(e) => {
										updateRunnerInfo(index, "name", e.currentTarget.value);
									}}
								/>
								<TextField
									label={`走者${index + 1} Twitch`}
									value={runner.twitch}
									onChange={(e) => {
										updateRunnerInfo(index, "twitch", e.currentTarget.value);
									}}
								/>
								<TextField
									label={`走者${index + 1} Twitter`}
									value={runner.twitter}
									onChange={(e) => {
										updateRunnerInfo(index, "twitter", e.currentTarget.value);
									}}
								/>
								<TextField
									label={`走者${index + 1} YouTube`}
									value={runner.youtube}
									onChange={(e) => {
										updateRunnerInfo(index, "youtube", e.currentTarget.value);
									}}
								/>
								<FormControl>
									<FormLabel>
										<TypoGraphy variant={"caption"}>
											走者{index + 1}カメラ
										</TypoGraphy>
									</FormLabel>
									<div
										style={{
											display: "grid",
											gridAutoFlow: "column",
											placeItems: "center",
										}}
									>
										<VideocamOffIcon />
										<Switch
											defaultValue={Boolean(runner.camera)}
											onChange={() => {
												// TODO: should prevent stale state reference
												updateRunnerInfo(index, "camera", (camera) => !camera);
											}}
										/>
										<VideocamIcon color={"secondary"} />
									</div>
								</FormControl>
								{/* 並べ替えは人物情報側の操作。オーディオ列の左に配置 */}
								<div
									style={{
										placeSelf: "center",
										display: "grid",
										gridTemplateRows: "1fr 1fr",
									}}
								>
									{index !== 0 && (
										<IconButton
											style={{gridRow: "1 / 2"}}
											onClick={() => {
												swapRunner(index, index - 1);
											}}
										>
											<IconUp />
										</IconButton>
									)}
									{index !== run.runners.length - 1 && (
										<IconButton
											style={{gridRow: "2 / 3"}}
											onClick={() => {
												swapRunner(index, index + 1);
											}}
										>
											<IconDown />
										</IconButton>
									)}
								</div>
								{audioChField("runners", index)}
								{audioChField("games", index)}
							</PersonRow>
						);
					})}

					{/* 解説 */}
					{run.commentators.map((maybeCommentator, index) => {
						const commentator = maybeCommentator ?? {
							name: "",
						};
						return (
							<PersonRow key={index} accent={ACCENT_COMMENTATOR} elevation={0}>
								<TextField
									label={`解説${index + 1} 名前`}
									value={commentator.name ?? ""}
									onChange={(e) => {
										updateCommentatorInfo(index, "name", e.currentTarget.value);
									}}
								/>
								<TextField
									label={`解説${index + 1} Twitch`}
									value={commentator.twitch ?? ""}
									onChange={(e) => {
										updateCommentatorInfo(
											index,
											"twitch",
											e.currentTarget.value,
										);
									}}
								/>
								<TextField
									label={`解説${index + 1} Twitter`}
									value={commentator.twitter ?? ""}
									onChange={(e) => {
										updateCommentatorInfo(
											index,
											"twitter",
											e.currentTarget.value,
										);
									}}
								/>
								<TextField
									label={`解説${index + 1} YouTube`}
									value={commentator.youtube ?? ""}
									onChange={(e) => {
										updateCommentatorInfo(
											index,
											"youtube",
											e.currentTarget.value,
										);
									}}
								/>
								{/* カメラ列は解説に無いので空セルで揃える */}
								<div />
								{/* 並べ替えは人物情報側の操作。オーディオ列の左に配置 */}
								<div
									style={{
										placeSelf: "center",
										display: "grid",
										gridTemplateRows: "1fr 1fr",
									}}
								>
									{index !== 0 && (
										<IconButton
											style={{gridRow: "1 / 2"}}
											onClick={() => {
												swapCommentator(index, index - 1);
											}}
										>
											<IconUp />
										</IconButton>
									)}
									{index !== run.commentators.length - 1 && (
										<IconButton
											style={{gridRow: "2 / 3"}}
											onClick={() => {
												swapCommentator(index, index + 1);
											}}
										>
											<IconDown />
										</IconButton>
									)}
								</div>
								{/* 解説不在でもマイク欄は常に表示し、走者と縦位置を揃える */}
								{audioChField("commentators", index)}
								{/* ゲーム音の列は解説に無いので空セル */}
								<div />
							</PersonRow>
						);
					})}

					<div
						style={{
							placeSelf: "end",
							display: "grid",
							gridAutoFlow: "column",
							gap: "8px",
						}}
					>
						<Button onClick={updateClicked}>更新</Button>
						<Button onClick={onFinish}>キャンセル</Button>
					</div>
				</Container>
			</Modal>
		</ThemeProvider>
	);
};
