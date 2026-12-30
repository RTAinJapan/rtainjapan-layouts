import Button from "@mui/material/Button";
import IconButton from "@mui/material/IconButton";
import TextField from "@mui/material/TextField";
import {FC, useState} from "react";
import {createTheme, styled, ThemeProvider} from "@mui/material/styles";
import {Commentator, Run, Runner, Studio} from "../../../../nodecg/replicants";
import {presetAudio} from "../../../../extension/lib/audio-preset";
import {useStudioId} from "../../../studio";
import {useReplicant} from "../../../use-replicant";
import Switch from "@mui/material/Switch";
import IconUp from "@mui/icons-material/KeyboardArrowUp";
import IconDown from "@mui/icons-material/KeyboardArrowDown";
import iconRunner from "../../../graphics/images/icon/icon_runner.svg";
import iconCommentator from "../../../graphics/images/icon/icon_commentary.svg";
import {isEqual} from "lodash";
import {
	STRIP_COUNTS,
	STRIP_TYPES,
	parseStrip,
} from "../../../../extension/lib/strip";

const Container = styled("div")({
	minHeight: 0,
	overflow: "auto",
	display: "grid",
	alignContent: "start",
	gap: "20px",
});

const Header = styled("div")({
	display: "grid",
	gridTemplateColumns: "minmax(0, 1fr) auto",
	gap: "24px",
	alignItems: "start",
});

const Title = styled("div")({
	fontSize: "32px",
	fontWeight: "bold",
	lineHeight: 1.25,
	overflowWrap: "anywhere",
});

const Category = styled("div")({
	fontSize: "20px",
	overflowWrap: "anywhere",
});

const Meta = styled("div")({
	marginTop: "8px",
	display: "flex",
	flexWrap: "wrap",
	gap: "4px 24px",
	fontSize: "18px",
	"& small": {
		marginRight: "8px",
		fontSize: "14px",
		color: "#616161",
	},
});

const GameFields = styled("div")({
	display: "grid",
	gridTemplateColumns: "repeat(6, minmax(0, 1fr))",
	gap: "8px",
});

const Actions = styled("div")({
	display: "flex",
	gap: "8px",
});

// 走者と解説の表。見出しは 1 回だけ出し、項目ごとに縦に揃える。
// 並べ替えは人の情報だけを入れ替え、マイク・ゲーム音は席に残るので、その境目に置く。
const Table = styled("table")({
	width: "100%",
	tableLayout: "fixed",
	borderCollapse: "collapse",
	"& th": {
		padding: "4px 8px",
		fontSize: "14px",
		fontWeight: "normal",
		textAlign: "left",
		color: "#616161",
	},
	"& td": {
		height: "60px",
		padding: "4px 8px",
		borderTop: "1px solid #e0e0e0",
		fontSize: "18px",
		overflowWrap: "anywhere",
	},
});

// アイコンはゲーム画面のネームプレートと同じもの。白抜きなので濃い背景に置く
const Badge: FC<{kind: "runner" | "commentator"; index: number}> = ({
	kind,
	index,
}) => (
	<span
		style={{
			padding: "5px 10px",
			borderRadius: "8px",
			display: "inline-flex",
			alignItems: "center",
			gap: "8px",
			color: "white",
			background: kind === "runner" ? "#1565c0" : "#2e7d32",
			fontWeight: "bold",
		}}
	>
		<img
			src={kind === "runner" ? iconRunner : iconCommentator}
			alt={kind === "runner" ? "走者" : "解説"}
			title={kind === "runner" ? "走者" : "解説"}
			width={26}
			height={26}
		/>
		{index + 1}
	</span>
);

const Empty = () => <span style={{color: "#9e9e9e"}}>-</span>;

/** 表の 1 マス。閲覧中は文字だけ、編集中は入力欄 */
const Cell: FC<{
	editing: boolean;
	label: string;
	value: string | null | undefined;
	strong?: boolean;
	onChange(value: string): void;
}> = ({editing, label, value, strong, onChange}) => (
	<td style={strong && !editing ? {fontSize: 22, fontWeight: "bold"} : {}}>
		{editing ? (
			<TextField
				hiddenLabel
				size='small'
				fullWidth
				value={value ?? ""}
				slotProps={{htmlInput: {"aria-label": label}}}
				onChange={(e) => onChange(e.target.value)}
			/>
		) : (
			value || <Empty />
		)}
	</td>
);

const SortButtons: FC<{
	index: number;
	count: number;
	onSwap(other: number): void;
}> = ({index, count, onSwap}) => (
	<div style={{display: "grid", gridTemplateRows: "28px 28px"}}>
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
				sx: {padding: "2px"},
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
			hiddenLabel
			size='small'
			fullWidth
			value={value ?? ""}
			slotProps={{select: {native: true}, htmlInput: {"aria-label": label}}}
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

	const audioCell = (
		kind: "runners" | "commentators" | "games",
		idx: number,
	) => {
		const strip = audioChannels()[kind][idx] ?? null;
		if (!editing) {
			return (
				<td>{strip ? stripLabel(strip, channelNames[strip]) : "未割当"}</td>
			);
		}
		const person = `${kind === "commentators" ? "解説" : "走者"}${idx + 1}`;
		return (
			<td>
				<AudioChannelSelect
					label={`${person} ${kind === "games" ? "ゲーム音" : "マイク"}`}
					kind={kind === "games" ? "game" : "mic"}
					value={strip}
					names={channelNames}
					usedBy={usedBy(kind, idx)}
					onValue={(strip) => setAudioCh(kind, idx, strip)}
				/>
			</td>
		);
	};

	const gameField = (
		label: string,
		value: string | number | null | undefined,
		columns: number,
		change: (value: string) => Partial<Run>,
	) => (
		<TextField
			size='small'
			label={label}
			value={value ?? ""}
			style={{gridColumn: `span ${columns}`}}
			onChange={(e) => {
				const changes = change(e.target.value);
				setRun((run) => ({...run, ...changes}));
			}}
		/>
	);

	return (
		<ThemeProvider theme={theme}>
			<Container>
				<Header>
					{editing ? (
						<GameFields>
							{gameField("タイトル", run.title, 3, (title) => ({title}))}
							{gameField("カテゴリ", run.category, 3, (category) => ({
								category,
							}))}
							{gameField("予定タイム", run.runDuration, 2, (runDuration) => ({
								runDuration,
							}))}
							{gameField("機種", run.platform, 2, (platform) => ({platform}))}
							{gameField("発売年", run.releaseYear, 2, (year) => ({
								releaseYear: parseInt(year) || null,
							}))}
						</GameFields>
					) : (
						<div>
							<Title>{run.title}</Title>
							<Category>{run.category}</Category>
							<Meta>
								<span>
									<small>予定タイム</small>
									{run.runDuration || <Empty />}
								</span>
								<span>
									<small>機種</small>
									{run.platform || <Empty />}
								</span>
								<span>
									<small>発売年</small>
									{run.releaseYear || <Empty />}
								</span>
							</Meta>
						</div>
					)}
					{editing ? (
						<Actions>
							<Button
								variant='outlined'
								onClick={() => props.onEditingChange(false)}
							>
								キャンセル
							</Button>
							<Button onClick={save}>保存</Button>
						</Actions>
					) : (
						<Actions>
							<Button
								variant='outlined'
								disabled={!props.edited}
								onClick={props.onDiscardEdit}
							>
								再読み込み
							</Button>
							<Button onClick={startEditing}>編集</Button>
						</Actions>
					)}
				</Header>

				<Table>
					<colgroup>
						<col style={{width: 88}} />
						<col style={{width: "20%"}} />
						<col />
						<col />
						<col />
						<col style={{width: 84}} />
						<col style={{width: 48}} />
						<col style={{width: 215}} />
						<col style={{width: 215}} />
					</colgroup>
					<thead>
						<tr>
							<th />
							<th>名前</th>
							<th>Twitch</th>
							<th>Twitter</th>
							<th>YouTube</th>
							<th>カメラ</th>
							<th />
							<th>マイク</th>
							<th>ゲーム音</th>
						</tr>
					</thead>
					<tbody>
						{run.runners.map((runner, index) => {
							const label = `走者${index + 1}`;
							const cell = (
								key: "name" | "twitch" | "twitter" | "youtube",
								name: string,
							) => (
								<Cell
									editing={editing}
									label={`${label} ${name}`}
									value={runner[key]}
									strong={key === "name"}
									onChange={(value) => updateRunnerInfo(index, key, value)}
								/>
							);
							return (
								<tr key={runner.pk}>
									<td>
										<Badge kind='runner' index={index} />
									</td>
									{cell("name", "名前")}
									{cell("twitch", "Twitch")}
									{cell("twitter", "Twitter")}
									{cell("youtube", "YouTube")}
									<td>
										{editing ? (
											<Switch
												checked={Boolean(runner.camera)}
												slotProps={{input: {"aria-label": `${label} カメラ`}}}
												onChange={(_, checked) =>
													updateRunnerInfo(index, "camera", checked)
												}
											/>
										) : runner.camera ? (
											"あり"
										) : (
											"なし"
										)}
									</td>
									<td>
										{editing && (
											<SortButtons
												index={index}
												count={run.runners.length}
												onSwap={(other) => swapRunner(index, other)}
											/>
										)}
									</td>
									{audioCell("runners", index)}
									{audioCell("games", index)}
								</tr>
							);
						})}
						{/* 解説がいなくても欄は出し、マイクを割り当てられるようにする */}
						{run.commentators.map((commentator, index) => {
							const label = `解説${index + 1}`;
							const cell = (
								key: "name" | "twitch" | "twitter" | "youtube",
								name: string,
							) => (
								<Cell
									editing={editing}
									label={`${label} ${name}`}
									value={commentator?.[key]}
									strong={key === "name"}
									onChange={(value) => updateCommentatorInfo(index, key, value)}
								/>
							);
							return (
								<tr key={index}>
									<td>
										<Badge kind='commentator' index={index} />
									</td>
									{cell("name", "名前")}
									{cell("twitch", "Twitch")}
									{cell("twitter", "Twitter")}
									{cell("youtube", "YouTube")}
									<td />
									<td>
										{editing && (
											<SortButtons
												index={index}
												count={run.commentators.length}
												onSwap={(other) => swapCommentator(index, other)}
											/>
										)}
									</td>
									{audioCell("commentators", index)}
									<td />
								</tr>
							);
						})}
					</tbody>
				</Table>
				{editing && (
					<Button
						variant='outlined'
						style={{justifySelf: "end"}}
						onClick={() => setAudio(presetAudio(preset, run))}
					>
						マイク・ゲーム音をプリセットに戻す
					</Button>
				)}
			</Container>
		</ThemeProvider>
	);
};
