import FormControl from "@mui/material/FormControl";
import FormLabel from "@mui/material/FormLabel";
import Button from "@mui/material/Button";
import IconButton from "@mui/material/IconButton";
import Paper from "@mui/material/Paper";
import TextField, {type TextFieldProps} from "@mui/material/TextField";
import TypoGraphy from "@mui/material/Typography";
import {FC, useState} from "react";
import {createTheme, styled, ThemeProvider} from "@mui/material/styles";
import {Commentator, Run, Runner, Studio} from "../../../../nodecg/replicants";
import {presetAudio} from "../../../../extension/lib/audio-preset";
import {ColoredButton} from "../lib/colored-button";
import {green, pink} from "@mui/material/colors";
import {useStudioId} from "../../../studio";
import {useReplicant} from "../../../use-replicant";
import MuiSwitch from "@mui/material/Switch";
import VideocamIcon from "@mui/icons-material/Videocam";
import VideocamOffIcon from "@mui/icons-material/VideocamOff";
import IconUp from "@mui/icons-material/KeyboardArrowUp";
import IconDown from "@mui/icons-material/KeyboardArrowDown";
import {isEqual} from "lodash";
import {
	STRIP_COUNTS,
	STRIP_TYPES,
	parseStrip,
} from "../../../../extension/lib/strip";

const Container = styled("div")({
	minHeight: 0,
	display: "grid",
	gridTemplateRows: "minmax(0, 1fr) auto",
	gap: "12px",
});

const Fields = styled("div")({
	overflow: "auto",
	display: "grid",
	gridAutoFlow: "row",
	alignContent: "start",
	gap: "8px",
});

const Actions = styled("div")({
	display: "grid",
	gridTemplateColumns: "repeat(2, 1fr)",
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

// 閲覧中は背景と下線を消して、書き換えられないことが分かるようにする
const Field: FC<TextFieldProps & {editing: boolean}> = ({
	editing,
	value,
	...props
}) => (
	<TextField
		{...props}
		fullWidth
		value={value ?? ""}
		slotProps={
			editing
				? {}
				: {
						input: {
							readOnly: true,
							disableUnderline: true,
							sx: {
								"&, &:hover, &.Mui-focused": {backgroundColor: "transparent"},
							},
						},
						inputLabel: {shrink: true},
					}
		}
	/>
);

const SortButtons: FC<{
	index: number;
	count: number;
	onSwap(other: number): void;
}> = ({index, count, onSwap}) => (
	<div
		style={{
			placeSelf: "center",
			display: "grid",
			gridTemplateRows: "1fr 1fr",
		}}
	>
		{index !== 0 && (
			<IconButton
				aria-label='上へ'
				style={{gridRow: "1 / 2"}}
				onClick={() => onSwap(index - 1)}
			>
				<IconUp />
			</IconButton>
		)}
		{index !== count - 1 && (
			<IconButton
				aria-label='下へ'
				style={{gridRow: "2 / 3"}}
				onClick={() => onSwap(index + 1)}
			>
				<IconDown />
			</IconButton>
		)}
	</div>
);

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

// 値は `ch/25` `aux/1` のようなストリップ。null は未割当
type Strip = string | null;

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

type Draft = {run: Run; audio: Studio["audio"]};

interface Props {
	run: Run;
	// このスタジオの WING のマイク・ゲーム音の割り当て
	audio: Studio["audio"];
	// 手で編集した内容があるか
	edited: boolean;
	editing: boolean;
	onEditingChange(editing: boolean): void;
	/** 変わったものだけを渡す */
	onSave(changes: Partial<Draft>): Promise<void>;
	onDiscardEdit(): void;
}

/**
 * スタジオに読み込んだゲームの情報と、マイク・ゲーム音の割り当て。
 * ふだんは閲覧のみで、「編集」を押すと書き換えられる。変更は「保存」でまとめて反映する。
 */
export const RunForm: FC<Props> = (props) => {
	const {editing} = props;
	const studio = useStudioId();
	const preset = useReplicant("audio-config")?.decks?.[studio];
	const channelNames = useReplicant("audio-channel-names") ?? {};

	// 編集を始めたときの内容と、編集中の内容
	const [base, setBase] = useState<Draft>();
	const [draft, setDraft] = useState<Draft>();
	const {run, audio} = (editing && draft) || props;

	const setRun = (update: (run: Run) => Run) =>
		setDraft((draft) => draft && {...draft, run: update(draft.run)});
	const setAudio = (audio: Studio["audio"]) =>
		setDraft((draft) => draft && {...draft, audio});

	const startEditing = () => {
		const current = {run: props.run, audio: props.audio};
		setBase(current);
		setDraft(current);
		props.onEditingChange(true);
	};

	const save = async () => {
		if (!base || !draft) {
			return;
		}
		try {
			if (props.run.pk !== draft.run.pk) {
				throw new Error("編集している間に、別のゲームが読み込まれました。");
			}
			// ゲームの情報は全スタジオで共通なので、ほかの人が先に変えていることがある
			if (
				!isEqual(base.run, props.run) &&
				!isEqual(base.run, draft.run) &&
				!confirm(
					"編集している間に、このゲームの情報が変更されました。上書きしますか？",
				)
			) {
				return;
			}
			await props.onSave({
				...(!isEqual(base.run, draft.run) && {run: draft.run}),
				...(!isEqual(base.audio, draft.audio) && {audio: draft.audio}),
			});
			props.onEditingChange(false);
		} catch (error) {
			// 入力は残しておく
			alert(`保存できませんでした。\n${String(error)}`);
		}
	};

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

	const swapRunner = (index1: number, index2: number) => {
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
	};

	const swapCommentator = (index1: number, index2: number) => {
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
	};

	// --- オーディオ (WING ch) 割り当て。各人の行に統合して表示する ---
	// いまの割り当て。長さは走者・解説の人数に合わせ、足りない分は未割当 (null) で埋める
	const audioChannels = () => {
		const fill = (arr: Strip[] | undefined, length: number) =>
			Array.from({length}, (_, i) => arr?.[i] ?? null);
		return {
			runners: fill(audio.runners, run.runners.length),
			commentators: fill(audio.commentators, run.commentators.length),
			games: fill(audio.games, run.runners.length),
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
		setAudio(next);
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
	) => {
		const label = kind === "games" ? "ゲーム音" : "マイク";
		const strip = audioChannels()[kind][idx] ?? null;
		return editing ? (
			<AudioChannelSelect
				label={label}
				kind={kind === "games" ? "game" : "mic"}
				value={strip}
				names={channelNames}
				usedBy={usedBy(kind, idx)}
				onValue={(strip) => setAudioCh(kind, idx, strip)}
			/>
		) : (
			<Field
				editing={false}
				size='small'
				label={label}
				value={strip ? stripLabel(strip, channelNames[strip]) : "未割当"}
			/>
		);
	};

	return (
		<ThemeProvider theme={theme}>
			<Container>
				<Fields>
					<RunnerRow>
						<Field
							editing={editing}
							value={run.title}
							label='タイトル'
							onChange={({currentTarget: {value}}) => {
								setRun((run) => ({...run, title: value}));
							}}
						/>
						<Field
							editing={editing}
							value={run.category}
							label='カテゴリ'
							onChange={({currentTarget: {value}}) => {
								setRun((run) => ({...run, category: value}));
							}}
						/>
					</RunnerRow>
					<RunnerRow>
						<Field
							editing={editing}
							value={run.runDuration}
							label='予定タイム'
							onChange={({currentTarget: {value}}) => {
								setRun((run) => ({...run, runDuration: value}));
							}}
						/>
						<Field
							editing={editing}
							value={run.platform}
							label='機種'
							onChange={({currentTarget: {value}}) => {
								setRun((run) => ({...run, platform: value}));
							}}
						/>
						<Field
							editing={editing}
							value={run.releaseYear}
							label='発売年'
							onChange={({currentTarget: {value}}) => {
								setRun((run) => ({
									...run,
									releaseYear: parseInt(value) || null,
								}));
							}}
						/>
					</RunnerRow>

					{run.runners.map((runner, index) => {
						return (
							<PersonRow key={runner.pk} accent={ACCENT_RUNNER} elevation={0}>
								<Field
									editing={editing}
									label={`走者${index + 1} 名前`}
									value={runner.name}
									onChange={(e) => {
										updateRunnerInfo(index, "name", e.currentTarget.value);
									}}
								/>
								<Field
									editing={editing}
									label={`走者${index + 1} Twitch`}
									value={runner.twitch}
									onChange={(e) => {
										updateRunnerInfo(index, "twitch", e.currentTarget.value);
									}}
								/>
								<Field
									editing={editing}
									label={`走者${index + 1} Twitter`}
									value={runner.twitter}
									onChange={(e) => {
										updateRunnerInfo(index, "twitter", e.currentTarget.value);
									}}
								/>
								<Field
									editing={editing}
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
										{editing ? (
											<>
												<VideocamOffIcon />
												<MuiSwitch
													color='primary'
													checked={Boolean(runner.camera)}
													onChange={() => {
														updateRunnerInfo(
															index,
															"camera",
															(camera) => !camera,
														);
													}}
												/>
												<VideocamIcon color='secondary' />
											</>
										) : runner.camera ? (
											<VideocamIcon
												color='secondary'
												titleAccess='カメラあり'
											/>
										) : (
											<VideocamOffIcon
												color='disabled'
												titleAccess='カメラなし'
											/>
										)}
									</div>
								</FormControl>
								{editing ? (
									<SortButtons
										index={index}
										count={run.runners.length}
										onSwap={(other) => swapRunner(index, other)}
									/>
								) : (
									<div />
								)}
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
								<Field
									editing={editing}
									label={`解説${index + 1} 名前`}
									value={commentator.name}
									onChange={(e) => {
										updateCommentatorInfo(index, "name", e.currentTarget.value);
									}}
								/>
								<Field
									editing={editing}
									label={`解説${index + 1} Twitch`}
									value={commentator.twitch}
									onChange={(e) => {
										updateCommentatorInfo(
											index,
											"twitch",
											e.currentTarget.value,
										);
									}}
								/>
								<Field
									editing={editing}
									label={`解説${index + 1} Twitter`}
									value={commentator.twitter}
									onChange={(e) => {
										updateCommentatorInfo(
											index,
											"twitter",
											e.currentTarget.value,
										);
									}}
								/>
								<Field
									editing={editing}
									label={`解説${index + 1} YouTube`}
									value={commentator.youtube}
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
								{editing ? (
									<SortButtons
										index={index}
										count={run.commentators.length}
										onSwap={(other) => swapCommentator(index, other)}
									/>
								) : (
									<div />
								)}
								{/* 解説不在でもマイク欄は常に表示し、走者と縦位置を揃える */}
								{audioChField("commentators", index)}
								{/* ゲーム音の列は解説に無いので空セル */}
								<div />
							</PersonRow>
						);
					})}
				</Fields>
				{editing ? (
					<Actions style={{gridTemplateColumns: "1fr 1fr auto"}}>
						<Button onClick={save}>保存</Button>
						<Button
							color='inherit'
							onClick={() => props.onEditingChange(false)}
						>
							キャンセル
						</Button>
						<Button
							variant='outlined'
							onClick={() => setAudio(presetAudio(preset, run))}
						>
							マイク・ゲーム音をプリセットに戻す
						</Button>
					</Actions>
				) : (
					<Actions>
						<ColoredButton color={pink} ButtonProps={{onClick: startEditing}}>
							編集
						</ColoredButton>
						<ColoredButton
							color={green}
							ButtonProps={{
								disabled: !props.edited,
								onClick: props.onDiscardEdit,
							}}
						>
							再読み込み
						</ColoredButton>
					</Actions>
				)}
			</Container>
		</ThemeProvider>
	);
};
