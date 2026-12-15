import "../styles/global";

import {useState, useEffect} from "react";
import CssBaseline from "@mui/material/CssBaseline";
import IconButton from "@mui/material/IconButton";
import EditIcon from "@mui/icons-material/Edit";
import CheckIcon from "@mui/icons-material/Check";
import UndoIcon from "@mui/icons-material/Undo";
import {useReplicant} from "../../use-replicant";
import {render} from "../../render";
import type {AudioConfig} from "../../../nodecg/generated/audio-config";
import {parseStrip, stripId} from "../../../extension/lib/strip";

// このパネルは「イベント開始前に1回だけ設定して放置」する内容に限定する。
//   - WING 接続情報 (IP / ポート / 閾値 / 配信 Main bus)
//   - 卓 (A/B) プリセットのデフォルト ch
//   - シーン切替に連動して動かすフェーダー (「シーン切替」パネルから使う)
// 各 run の卓選択・走者/解説 ch 入力は配信担当ダッシュボード (tech) の
// 「編集：現在/次のゲーム」モーダル側で行う (schedule/edit.tsx)。
//
// イベント中の誤操作で設定を書き換えないよう、鉛筆アイコンで編集開始 →
// チェックで確定 (replicant 反映) / Undo で破棄、という編集ロックを設ける。
// 編集中の入力はすべてローカルのドラフトに溜め、確定時のみ audio-config へ書く。

const configRep = nodecg.Replicant("audio-config");

const labelStyle: React.CSSProperties = {
	fontSize: 12,
	opacity: 0.7,
	display: "block",
	marginBottom: 2,
};

const fmtCsv = (arr?: string[]) => (arr ?? []).join(", ");

// 卓プリセットの 1 欄を解釈する。`ch/1, aux/2` のようにカンマ区切りで書く。
// 数字だけなら ch とみなす (`1` → `ch/1`)。解釈できなかったものは bad に入れる
const parseStripList = (csv: string): {value: string[]; bad: string[]} => {
	const value: string[] = [];
	const bad: string[] = [];
	for (const token of csv.split(",")) {
		const t = token.trim().toLowerCase();
		if (t === "") continue;
		const ref = parseStrip(/^\d+$/.test(t) ? `ch/${t}` : t);
		if (ref) value.push(stripId(ref));
		else bad.push(token.trim());
	}
	return {value, bad};
};

type DeckText = {runners: string; commentators: string; games: string};
type DecksText = {A: DeckText; B: DeckText};
type DeckField = `deck.${keyof DecksText}.${keyof DeckText}`;

const deckRowLabels: Record<keyof DeckText, string> = {
	runners: "走者",
	commentators: "解説",
	games: "ゲーム音",
};

// 卓プリセットを解釈する。直せない入力があれば、どの欄が何で駄目かをすべて返す
const parseDecks = (
	text: DecksText,
):
	| {value: NonNullable<AudioConfig["decks"]>; errors: []}
	| {value: null; errors: Array<{field: DeckField; message: string}>} => {
	const errors: Array<{field: DeckField; message: string}> = [];
	const deck = (d: keyof DecksText) => {
		const kinds = ["runners", "commentators", "games"] as const;
		const [runners, commentators, games] = kinds.map((kind) => {
			const {value, bad} = parseStripList(text[d][kind]);
			if (bad.length > 0) {
				errors.push({
					field: `deck.${d}.${kind}`,
					message: `${d}卓プリセットの${deckRowLabels[kind]}: 「${bad.join("」「")}」は ch/1〜ch/40 か aux/1〜aux/8 で入力してください`,
				});
			}
			return value;
		});
		return {
			runners: runners ?? [],
			commentators: commentators ?? [],
			games: games ?? [],
		};
	};
	const value = {A: deck("A"), B: deck("B")};
	if (errors.length > 0) return {value: null, errors};
	return {value, errors: []};
};

const decksToText = (decks?: AudioConfig["decks"]): DecksText => ({
	A: {
		runners: fmtCsv(decks?.A?.runners),
		commentators: fmtCsv(decks?.A?.commentators),
		games: fmtCsv(decks?.A?.games),
	},
	B: {
		runners: fmtCsv(decks?.B?.runners),
		commentators: fmtCsv(decks?.B?.commentators),
		games: fmtCsv(decks?.B?.games),
	},
});

// シーン連動フェーダーの入力。数値も文字列のまま持ち、確定時に解釈する
// (数値のまま持つと "-" を打った時点で 0 に戻ってしまい、負の値を打てない)。
type SceneFade = NonNullable<AudioConfig["sceneFade"]>;
type FadeCurve = NonNullable<SceneFade["fadeInCurve"]>;
type StripKey = keyof NonNullable<SceneFade["strips"]>;
type FadeText = {
	enabled: boolean;
	standaloneFadeMs: string;
	fallbackDurationMs: string;
	fadeInCurve: FadeCurve;
	fadeOutCurve: FadeCurve;
	strips: Record<StripKey, {target: string; levelDb: string}>;
};

const stripRows: Array<{key: StripKey; label: string}> = [
	{key: "music", label: "BGM"},
	{key: "deckA", label: "A卓"},
	{key: "deckB", label: "B卓"},
	{key: "video", label: "動画の音声"},
];

const curveOptions: Array<{value: FadeCurve; label: string}> = [
	{value: "linear", label: "一定の速さ"},
	{value: "easeIn", label: "ゆっくり動き出す"},
	{value: "easeOut", label: "ゆっくり止まる"},
	{value: "easeInOut", label: "ゆっくり動き出して止まる"},
];

const STRIP_PATTERN = /^(ch|aux|bus|main|mtx|dca)\/[1-9][0-9]?$/;

const fadeToText = (fade?: SceneFade): FadeText => {
	const strip = (key: StripKey) => ({
		target: fade?.strips?.[key]?.target ?? "",
		levelDb: String(fade?.strips?.[key]?.levelDb ?? 0),
	});
	return {
		enabled: fade?.enabled ?? false,
		standaloneFadeMs: String(fade?.standaloneFadeMs ?? 2000),
		fallbackDurationMs: String(fade?.fallbackDurationMs ?? 500),
		fadeInCurve: fade?.fadeInCurve ?? "linear",
		fadeOutCurve: fade?.fadeOutCurve ?? "linear",
		strips: {
			music: strip("music"),
			deckA: strip("deckA"),
			deckB: strip("deckB"),
			video: strip("video"),
		},
	};
};

// 入力欄を指す名前。エラーのある欄を赤くするのに使う
type FadeField =
	| "standaloneFadeMs"
	| "fallbackDurationMs"
	| `${StripKey}.target`
	| `${StripKey}.levelDb`;
type FadeError = {field: FadeField; message: string};

// 入力を解釈する。直せない入力があれば、どの欄が何で駄目かをすべて返す
const parseFade = (
	text: FadeText,
): {value: SceneFade; errors: []} | {value: null; errors: FadeError[]} => {
	const errors: FadeError[] = [];
	const time = (
		field: "standaloneFadeMs" | "fallbackDurationMs",
		label: string,
	) => {
		const ms = Number(text[field]);
		if (text[field].trim() === "" || !(ms >= 0)) {
			errors.push({
				field,
				message: `${label}: 0 以上の数値で入力してください`,
			});
		}
		return ms;
	};
	const standaloneFadeMs = time("standaloneFadeMs", "BGM・動画のフェード時間");
	const fallbackDurationMs = time(
		"fallbackDurationMs",
		"トランジションの長さが不明なとき",
	);
	const strips = {} as NonNullable<SceneFade["strips"]>;
	for (const {key, label} of stripRows) {
		const target = text.strips[key].target.trim().toLowerCase();
		const levelDb = Number(text.strips[key].levelDb);
		if (target !== "" && !STRIP_PATTERN.test(target)) {
			errors.push({
				field: `${key}.target`,
				message: `${label}: ストリップは ch/37 や bus/5 のように入力してください`,
			});
		}
		if (
			text.strips[key].levelDb.trim() === "" ||
			!(levelDb >= -144 && levelDb <= 10)
		) {
			errors.push({
				field: `${key}.levelDb`,
				message: `${label}: 既定値は -144 〜 10 (dB) で入力してください`,
			});
		}
		strips[key] = {target, levelDb};
	}
	if (errors.length > 0) return {value: null, errors};
	return {
		value: {
			enabled: text.enabled,
			standaloneFadeMs,
			fallbackDurationMs,
			fadeInCurve: text.fadeInCurve,
			fadeOutCurve: text.fadeOutCurve,
			strips,
		},
		errors: [],
	};
};

// エラーのある入力欄の見た目。枠を赤くする (大きさは変えない)
const inputStyle = (invalid: boolean): React.CSSProperties => ({
	width: "100%",
	...(invalid ? {outline: "2px solid #ef4444", outlineOffset: -1} : {}),
});

const ConnectionSettings = ({
	value,
	edit,
	onPatch,
}: {
	value: AudioConfig;
	edit: boolean;
	onPatch: (patch: Partial<AudioConfig>) => void;
}) => {
	const status = useReplicant("audio-status");

	// 「最終受信から何秒」を動かすため1秒ごとに再描画
	const [now, setNow] = useState(Date.now());
	useEffect(() => {
		const id = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(id);
	}, []);

	const state = status?.state ?? "unconfigured";
	const lastAt = status?.lastReceivedAt ?? null;
	const sinceSec = lastAt != null ? Math.floor((now - lastAt) / 1000) : null;

	const indicator =
		state === "receiving"
			? {color: "#22c55e", label: "疎通OK（メーター受信中）"}
			: state === "connecting"
				? {color: "#f59e0b", label: "接続待ち（応答なし）"}
				: {color: "#9ca3af", label: "未設定"};

	const numInput = (
		label: string,
		val: number,
		fallback: number,
		onValue: (n: number) => void,
		parse: (s: string) => number = (s) => parseInt(s, 10),
	) => (
		<div>
			<label style={labelStyle}>{label}</label>
			<input
				type='number'
				value={val}
				disabled={!edit}
				style={{width: "100%"}}
				onChange={(e) => {
					const n = parse(e.currentTarget.value);
					onValue(Number.isNaN(n) ? fallback : n);
				}}
			/>
		</div>
	);

	return (
		<div
			style={{
				display: "grid",
				gridTemplateColumns: "1fr 90px 90px",
				gap: 8,
				alignItems: "end",
				marginBottom: 12,
				paddingBottom: 12,
				borderBottom: "1px solid #2a2e36",
			}}
		>
			<div>
				<label style={labelStyle}>WING IP アドレス</label>
				<input
					type='text'
					placeholder='192.168.x.x'
					value={value.address ?? ""}
					disabled={!edit}
					style={{width: "100%"}}
					onChange={(e) => onPatch({address: e.currentTarget.value})}
				/>
			</div>
			{numInput("TCP ポート", value.tcpPort ?? 2222, 2222, (n) =>
				onPatch({tcpPort: n}),
			)}
			{numInput("OSC ポート", value.oscPort ?? 2223, 2223, (n) =>
				onPatch({oscPort: n}),
			)}

			{numInput("受信ポート", value.meterRecvPort ?? 14135, 14135, (n) =>
				onPatch({meterRecvPort: n}),
			)}
			<div>
				<label style={labelStyle}>配信用 Main bus</label>
				<select
					value={value.streamingMainIndex ?? 1}
					disabled={!edit}
					style={{width: "100%"}}
					onChange={(e) =>
						onPatch({
							streamingMainIndex: parseInt(e.currentTarget.value, 10) || 1,
						})
					}
				>
					{[1, 2, 3, 4].map((m) => (
						<option key={m} value={m}>
							Main {m}
						</option>
					))}
				</select>
			</div>
			<div />

			{numInput(
				"閾値 mic (dBFS)",
				value.thresholdDb ?? -40,
				-40,
				(n) => onPatch({thresholdDb: n}),
				parseFloat,
			)}
			{numInput(
				"ヒステリシス",
				value.hysteresisDb ?? 3,
				3,
				(n) => onPatch({hysteresisDb: n}),
				parseFloat,
			)}
			{numInput("hold (ms)", value.holdMs ?? 300, 300, (n) =>
				onPatch({holdMs: n}),
			)}

			{numInput(
				"閾値 game (dB)",
				value.mainSendThresholdDb ?? -60,
				-60,
				(n) => onPatch({mainSendThresholdDb: n}),
				parseFloat,
			)}
			<div style={{gridColumn: "2 / 4"}} />

			<div
				style={{
					gridColumn: "1 / 4",
					fontSize: 12,
					display: "flex",
					alignItems: "center",
					gap: 8,
				}}
			>
				<span
					style={{
						width: 10,
						height: 10,
						borderRadius: "50%",
						background: indicator.color,
						boxShadow:
							state === "receiving" ? `0 0 6px ${indicator.color}` : "none",
						display: "inline-block",
						flexShrink: 0,
					}}
				/>
				<span style={{color: indicator.color}}>{indicator.label}</span>
				{state !== "unconfigured" && sinceSec != null && (
					<span style={{opacity: 0.6}}>
						最終受信 {sinceSec === 0 ? "たった今" : `${sinceSec}秒前`}
					</span>
				)}
				{state === "connecting" && lastAt == null && (
					<span style={{opacity: 0.6}}>まだ一度も受信していません</span>
				)}
			</div>
		</div>
	);
};

// A 卓 / B 卓の音が配信に乗っているか (deck-on-air)。卓の Rちゃんのライトと同じ状態。
// 判定に使うのは、上の「シーン切替」の A卓 / B卓のストリップ
const DECK_STATE_VIEW = {
	on: {color: "#ef4444", label: "配信中"},
	off: {color: "#6b7280", label: "配信に出ていない"},
	unknown: {color: "#f59e0b", label: "不明"},
} as const;

const DeckOnAirStatus = () => {
	const deckOnAir = useReplicant("deck-on-air");
	return (
		<div
			style={{
				fontSize: 12,
				display: "flex",
				flexWrap: "wrap",
				alignItems: "center",
				gap: 16,
				marginBottom: 12,
				paddingBottom: 12,
				borderBottom: "1px solid #2a2e36",
			}}
		>
			<span style={{opacity: 0.7}}>Rちゃん (卓の on-air)</span>
			{(["A", "B"] as const).map((deck) => {
				const d = deckOnAir?.[deck];
				const view = DECK_STATE_VIEW[d?.state ?? "unknown"];
				return (
					<span
						key={deck}
						style={{display: "flex", alignItems: "center", gap: 6}}
					>
						<span
							style={{
								width: 10,
								height: 10,
								borderRadius: "50%",
								background: view.color,
								boxShadow: d?.state === "on" ? `0 0 6px ${view.color}` : "none",
								display: "inline-block",
							}}
						/>
						<span>{deck}卓</span>
						<span style={{color: view.color}}>{view.label}</span>
						{d?.state === "unknown" && d.reason && (
							<span style={{opacity: 0.6}}>({d.reason})</span>
						)}
					</span>
				);
			})}
		</div>
	);
};

// 卓 (A/B) プリセットの編集。編集中は decksText(文字列バッファ)を表示、
// 非編集中は replicant の値をそのまま表示する。
const DeckTemplates = ({
	readDecks,
	decksText,
	edit,
	invalid,
	onText,
}: {
	readDecks: AudioConfig["decks"];
	decksText: DecksText;
	edit: boolean;
	// エラーのある入力欄
	invalid: ReadonlySet<string>;
	onText: (d: "A" | "B", kind: keyof DeckText, value: string) => void;
}) => {
	const rows: Array<{
		kind: keyof DeckText;
		label: string;
		placeholder: string;
	}> = [
		{kind: "runners", label: "走者", placeholder: "ch/1, ch/2, ..."},
		{kind: "commentators", label: "解説", placeholder: "ch/5, ..."},
		{kind: "games", label: "ゲーム音", placeholder: "ch/25, aux/1, ..."},
	];

	return (
		<details style={{marginTop: 6}} open>
			<summary style={{cursor: "pointer", fontSize: 13, opacity: 0.7}}>
				卓プリセット
			</summary>
			<div style={{marginTop: 8, fontSize: 12, opacity: 0.7}}>
				WINGのストリップを ch/1 (ch 1〜40) や aux/1 (aux 1〜8)
				のようにカンマ区切りで入力。数字だけなら ch
			</div>
			{(["A", "B"] as const).map((d) => (
				<div key={d} style={{marginTop: 6}}>
					<label style={labelStyle}>{d}卓プリセット</label>
					<div
						style={{display: "grid", gridTemplateColumns: "60px 1fr", gap: 6}}
					>
						{rows.map((r) => (
							<div key={r.kind} style={{display: "contents"}}>
								<div style={{fontSize: 11, opacity: 0.6, alignSelf: "center"}}>
									{r.label}
								</div>
								<input
									type='text'
									value={
										edit
											? decksText[d][r.kind]
											: fmtCsv(readDecks?.[d]?.[r.kind])
									}
									disabled={!edit}
									placeholder={r.placeholder}
									aria-invalid={invalid.has(`deck.${d}.${r.kind}`)}
									style={inputStyle(invalid.has(`deck.${d}.${r.kind}`))}
									onChange={(e) => onText(d, r.kind, e.currentTarget.value)}
								/>
							</div>
						))}
					</div>
				</div>
			))}
		</details>
	);
};

// シーン切替に連動して動かすフェーダーの設定。
const SceneFadeSettings = ({
	text,
	edit,
	invalid,
	onChange,
}: {
	text: FadeText;
	edit: boolean;
	// エラーのある入力欄
	invalid: ReadonlySet<FadeField>;
	onChange: (text: FadeText) => void;
}) => {
	const setStrip = (
		key: StripKey,
		patch: Partial<FadeText["strips"][StripKey]>,
	) =>
		onChange({
			...text,
			strips: {...text.strips, [key]: {...text.strips[key], ...patch}},
		});

	const curveSelect = (
		label: string,
		field: "fadeInCurve" | "fadeOutCurve",
	) => (
		<div>
			<label style={labelStyle}>{label}</label>
			<select
				value={text[field]}
				disabled={!edit}
				style={{width: "100%"}}
				onChange={(e) =>
					onChange({...text, [field]: e.currentTarget.value as FadeCurve})
				}
			>
				{curveOptions.map((c) => (
					<option key={c.value} value={c.value}>
						{c.label}
					</option>
				))}
			</select>
		</div>
	);

	return (
		<details
			style={{
				marginBottom: 12,
				paddingBottom: 12,
				borderBottom: "1px solid #2a2e36",
			}}
			open
		>
			<summary style={{cursor: "pointer", fontSize: 13, opacity: 0.7}}>
				シーン連動フェーダー
			</summary>
			<label
				style={{
					display: "flex",
					alignItems: "center",
					gap: 6,
					fontSize: 13,
					marginTop: 8,
				}}
			>
				<input
					type='checkbox'
					checked={text.enabled}
					disabled={!edit}
					onChange={(e) =>
						onChange({...text, enabled: e.currentTarget.checked})
					}
				/>
				シーン切替に合わせてフェーダーを動かす
			</label>
			<div
				style={{
					display: "grid",
					gridTemplateColumns: "90px 1fr 90px",
					gap: 6,
					marginTop: 6,
					alignItems: "center",
				}}
			>
				<div />
				<div style={{fontSize: 11, opacity: 0.6}}>ストリップ</div>
				<div style={{fontSize: 11, opacity: 0.6}}>既定値 (dB)</div>
				{stripRows.map((row) => (
					<div key={row.key} style={{display: "contents"}}>
						<div style={{fontSize: 11, opacity: 0.6}}>{row.label}</div>
						<input
							type='text'
							value={text.strips[row.key].target}
							disabled={!edit}
							placeholder='ch/37'
							aria-invalid={invalid.has(`${row.key}.target`)}
							style={inputStyle(invalid.has(`${row.key}.target`))}
							onChange={(e) =>
								setStrip(row.key, {target: e.currentTarget.value})
							}
						/>
						<input
							type='text'
							inputMode='decimal'
							value={text.strips[row.key].levelDb}
							disabled={!edit}
							aria-invalid={invalid.has(`${row.key}.levelDb`)}
							style={inputStyle(invalid.has(`${row.key}.levelDb`))}
							onChange={(e) =>
								setStrip(row.key, {levelDb: e.currentTarget.value})
							}
						/>
					</div>
				))}
			</div>
			<div
				style={{
					display: "grid",
					gridTemplateColumns: "1fr 1fr",
					gap: 8,
					marginTop: 8,
				}}
			>
				{curveSelect("上げるときの動き", "fadeInCurve")}
				{curveSelect("下げるときの動き", "fadeOutCurve")}
				{(
					[
						["standaloneFadeMs", "BGM・動画のフェード時間 (ms)"],
						["fallbackDurationMs", "トランジションの長さが不明なとき (ms)"],
					] as const
				).map(([field, label]) => (
					<div key={field}>
						<label style={labelStyle}>{label}</label>
						<input
							type='text'
							inputMode='numeric'
							value={text[field]}
							disabled={!edit}
							aria-invalid={invalid.has(field)}
							style={inputStyle(invalid.has(field))}
							onChange={(e) =>
								onChange({...text, [field]: e.currentTarget.value})
							}
						/>
					</div>
				))}
			</div>
		</details>
	);
};

const App = () => {
	const config = useReplicant("audio-config");
	const [edit, setEdit] = useState(false);
	const [draft, setDraft] = useState<AudioConfig>({});
	const [decksText, setDecksText] = useState<DecksText>(decksToText());
	const [fadeText, setFadeText] = useState<FadeText>(fadeToText());
	// 確定に失敗したら、直るまで入力のエラーを出し続ける
	const [showErrors, setShowErrors] = useState(false);
	const fadeErrors = edit && showErrors ? parseFade(fadeText).errors : [];
	const deckErrors = edit && showErrors ? parseDecks(decksText).errors : [];
	const inputErrors: Array<{field: string; message: string}> = [
		...fadeErrors,
		...deckErrors,
	];

	// 非編集中は replicant の最新値をドラフトに同期する。
	// 編集中は外部更新でドラフトを上書きしない。
	useEffect(() => {
		if (!edit) {
			setDraft(config ?? {});
			setDecksText(decksToText(config?.decks));
			setFadeText(fadeToText(config?.sceneFade));
		}
	}, [config, edit]);

	const patch = (p: Partial<AudioConfig>) => setDraft((d) => ({...d, ...p}));
	const setText = (d: "A" | "B", kind: keyof DeckText, value: string) =>
		setDecksText((t) => ({...t, [d]: {...t[d], [kind]: value}}));

	const confirm = () => {
		const {value: sceneFade} = parseFade(fadeText);
		const {value: decks} = parseDecks(decksText);
		if (!sceneFade || !decks) {
			setShowErrors(true);
			return;
		}
		// 既知のキーだけで構築して書き込む。draft をそのまま展開すると、
		// 旧スキーマ時代の残存キーが混ざった場合に additionalProperties:false の
		// 検証で例外になり確定が中断してしまうため、ホワイトリストで組み立てる。
		const cleaned: AudioConfig = {
			address: draft.address ?? "",
			tcpPort: draft.tcpPort ?? 2222,
			oscPort: draft.oscPort ?? 2223,
			meterRecvPort: draft.meterRecvPort ?? 14135,
			streamingMainIndex: draft.streamingMainIndex ?? 1,
			thresholdDb: draft.thresholdDb ?? -40,
			hysteresisDb: draft.hysteresisDb ?? 3,
			holdMs: draft.holdMs ?? 300,
			mainSendThresholdDb: draft.mainSendThresholdDb ?? -60,
			decks,
			sceneFade,
		};
		configRep.value = cleaned;
		setShowErrors(false);
		setEdit(false);
	};

	const cancel = () => {
		setDraft(config ?? {});
		setDecksText(decksToText(config?.decks));
		setFadeText(fadeToText(config?.sceneFade));
		setShowErrors(false);
		setEdit(false);
	};

	const value = edit ? draft : (config ?? {});

	return (
		<div style={{padding: 12, fontFamily: "sans-serif"}}>
			{/* <details> の中身は box-sizing を親から引き継げず、幅 100% の入力欄が
			    枠の分だけはみ出す。中身の先頭で指定し直す */}
			<style>{"details > * { box-sizing: border-box; }"}</style>
			<div
				style={{
					display: "flex",
					alignItems: "center",
					gap: 8,
					marginBottom: 8,
				}}
			>
				<span style={{fontSize: 12, opacity: 0.6}}>{edit ? "編集中" : ""}</span>
				<span style={{marginLeft: "auto"}} />
				{edit ? (
					<>
						<IconButton size='small' title='確定' onClick={confirm}>
							<CheckIcon />
						</IconButton>
						<IconButton size='small' title='取消' onClick={cancel}>
							<UndoIcon />
						</IconButton>
					</>
				) : (
					<IconButton size='small' title='編集' onClick={() => setEdit(true)}>
						<EditIcon />
					</IconButton>
				)}
			</div>
			{/* 入力のエラーは、どの欄のものでもここにまとめて出す。該当の欄は赤枠にする */}
			{inputErrors.length > 0 && (
				<div style={{color: "#ef4444", fontSize: 12, marginBottom: 8}}>
					{inputErrors.map((e) => (
						<div key={e.field}>{e.message}</div>
					))}
				</div>
			)}
			<ConnectionSettings value={value} edit={edit} onPatch={patch} />
			<SceneFadeSettings
				text={edit ? fadeText : fadeToText(config?.sceneFade)}
				edit={edit}
				invalid={new Set(fadeErrors.map((e) => e.field))}
				onChange={setFadeText}
			/>
			<DeckOnAirStatus />
			<DeckTemplates
				readDecks={config?.decks}
				decksText={decksText}
				edit={edit}
				invalid={new Set(deckErrors.map((e) => e.field))}
				onText={setText}
			/>
		</div>
	);
};

render(
	<>
		<CssBaseline />
		<App />
	</>,
);
