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
import {
	initLevelsOf,
	type InitLevels,
} from "../../../extension/lib/personal-mix-init";
import {parseStrip, stripId} from "../../../extension/lib/strip";

// このパネルは「イベント開始前に1回だけ設定して放置」する内容に限定する。
//   - WING 接続情報 (IP / ポート / 閾値 / 配信 Main bus)
//   - 卓 (A/B) プリセットのデフォルト ch と、各席のヘッドセットに送るバス
//   - 会場の拍手 (両卓共通) のストリップ
//   - 個別ミックスのフェーダーを初期化するときの音量
//   - シーン切替に連動して動かすフェーダー (配信担当ダッシュボードのシーン切替から使う)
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

const fmtCsv = (arr?: Array<string | number>) => (arr ?? []).join(", ");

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

// 席のヘッドセットに送るバスの欄を解釈する。`1, 2` のようにカンマ区切りで書く。
// `bus/1` と書いてもよい
const parseBusList = (csv: string): {value: number[]; bad: string[]} => {
	const value: number[] = [];
	const bad: string[] = [];
	for (const token of csv.split(",")) {
		const t = token.trim().toLowerCase();
		if (t === "") continue;
		const bus = Number(/^(?:bus\/)?(\d+)$/.exec(t)?.[1]);
		if (bus >= 1 && bus <= 16) value.push(bus);
		else bad.push(token.trim());
	}
	return {value, bad};
};

type DeckText = {
	runners: string;
	commentators: string;
	games: string;
	headsetBuses: string;
};
type DecksText = {A: DeckText; B: DeckText};
type DeckField = `deck.${keyof DecksText}.${keyof DeckText}`;

const deckRowLabels: Record<keyof DeckText, string> = {
	runners: "走者",
	commentators: "解説",
	games: "ゲーム音",
	headsetBuses: "HSバス",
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
		const headsetBuses = parseBusList(text[d].headsetBuses);
		if (headsetBuses.bad.length > 0) {
			errors.push({
				field: `deck.${d}.headsetBuses`,
				message: `${d}卓プリセットの${deckRowLabels.headsetBuses}: 「${headsetBuses.bad.join("」「")}」は 1〜16 で入力してください`,
			});
		}
		return {
			runners: runners ?? [],
			commentators: commentators ?? [],
			games: games ?? [],
			headsetBuses: headsetBuses.value,
		};
	};
	const value = {A: deck("A"), B: deck("B")};
	if (errors.length > 0) return {value: null, errors};
	return {value, errors: []};
};

const deckToText = (
	deck?: NonNullable<AudioConfig["decks"]>["A"],
): DeckText => ({
	runners: fmtCsv(deck?.runners),
	commentators: fmtCsv(deck?.commentators),
	games: fmtCsv(deck?.games),
	headsetBuses: fmtCsv(deck?.headsetBuses),
});

const decksToText = (decks?: AudioConfig["decks"]): DecksText => ({
	A: deckToText(decks?.A),
	B: deckToText(decks?.B),
});

// 会場の拍手の欄を解釈する。L と R の 2 つまで
const parseCrowd = (
	text: string,
):
	| {value: NonNullable<AudioConfig["crowdStrips"]>; errors: []}
	| {value: null; errors: Array<{field: string; message: string}>} => {
	const {value, bad} = parseStripList(text);
	const [left, right] = value;
	const problem =
		bad.length > 0
			? `「${bad.join("」「")}」は ch/1〜ch/40 か aux/1〜aux/8 で入力してください`
			: value.length > 2
				? "L と R の 2 つまでで入力してください"
				: null;
	if (problem) {
		return {
			value: null,
			errors: [{field: "crowd", message: `会場の拍手: ${problem}`}],
		};
	}
	if (left === undefined) return {value: [], errors: []};
	return {value: right === undefined ? [left] : [left, right], errors: []};
};

// 個別ミックスを初期化するときの音量の入力
type MixInitText = Record<keyof InitLevels, string>;

const mixInitRows: Array<{key: keyof InitLevels; label: string}> = [
	{key: "selfDb", label: "自分の声 (dB)"},
	{key: "othersDb", label: "ほかの人の声 (dB)"},
	{key: "gameDb", label: "ゲーム音 (dB)"},
	{key: "crowdDb", label: "会場の拍手 (dB)"},
];

const mixInitToText = (config?: AudioConfig | null): MixInitText => {
	const {selfDb, othersDb, gameDb, crowdDb} = initLevelsOf(config);
	return {
		selfDb: String(selfDb),
		othersDb: String(othersDb),
		gameDb: String(gameDb),
		crowdDb: String(crowdDb),
	};
};

const parseMixInit = (text: MixInitText) => {
	const errors: Array<{field: string; message: string}> = [];
	const level = (key: keyof InitLevels) => {
		const db = Number(text[key]);
		if (text[key].trim() === "" || !(db >= -144 && db <= 10)) {
			const label = mixInitRows.find((r) => r.key === key)?.label ?? key;
			errors.push({
				field: `mixInit.${key}`,
				message: `フェーダー初期化の${label}: -144 〜 10 で入力してください`,
			});
		}
		return db;
	};
	const value: InitLevels = {
		selfDb: level("selfDb"),
		othersDb: level("othersDb"),
		gameDb: level("gameDb"),
		crowdDb: level("crowdDb"),
	};
	return errors.length > 0 ? {value: null, errors} : {value, errors};
};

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

const STATUS_COLOR = {
	green: "#22c55e",
	yellow: "#f59e0b",
	red: "#ef4444",
	gray: "#9ca3af",
};

type StatusItem = {
	color: string;
	label: string;
	detail?: string;
	// 直すために何をすればよいかの案内
	hint?: string;
};

const StatusRow = ({title, item}: {title: string; item: StatusItem}) => (
	<div>
		<div style={{display: "flex", alignItems: "center", gap: 8}}>
			<span style={{width: 40, flexShrink: 0, opacity: 0.7}}>{title}</span>
			<span
				style={{
					width: 10,
					height: 10,
					borderRadius: "50%",
					background: item.color,
					boxShadow:
						item.color === STATUS_COLOR.green
							? `0 0 6px ${item.color}`
							: "none",
					flexShrink: 0,
				}}
			/>
			<span style={{color: item.color}}>{item.label}</span>
			{item.detail && <span style={{opacity: 0.6}}>{item.detail}</span>}
		</div>
		{item.hint && (
			<div style={{marginLeft: 66, marginTop: 2, opacity: 0.8}}>
				{item.hint}
			</div>
		)}
	</div>
);

const ConnectionSettings = ({
	value,
	edit,
	onPatch,
}: {
	value: AudioConfig;
	edit: boolean;
	onPatch: (patch: Partial<AudioConfig>) => void;
}) => {
	// 保存済みの受信ポート。value は編集中だと未確定の値なので、案内には使わない
	const meterRecvPort = useReplicant("audio-config")?.meterRecvPort ?? 14135;
	const status = useReplicant("audio-status");

	// 「最終受信から何秒」を動かすため1秒ごとに再描画
	const [now, setNow] = useState(Date.now());
	useEffect(() => {
		const id = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(id);
	}, []);

	const state = status?.state ?? "unconfigured";
	const lastAt = status?.lastReceivedAt ?? null;
	// now は 1 秒ごとにしか進まないので、lastAt のほうが新しいことがある
	const sinceSec =
		lastAt != null ? Math.max(0, Math.floor((now - lastAt) / 1000)) : null;

	const connected = status?.connected ?? false;
	const micCount = status?.micCount ?? 0;

	// WING と通信できているか。マイクの割り当てとは関係なく決まる
	const connection: StatusItem =
		state === "unconfigured"
			? {color: STATUS_COLOR.gray, label: "未設定"}
			: connected
				? {color: STATUS_COLOR.green, label: "接続OK"}
				: {
						color: STATUS_COLOR.red,
						label: "接続できません",
						detail: "WING から応答がありません",
					};

	// 現在のゲームの走者・解説のマイク。ゲーム音は含めない
	const mic: StatusItem = !connected
		? {
				color: STATUS_COLOR.gray,
				label: micCount > 0 ? `割り当てあり（${micCount}本）` : "割り当てなし",
				detail: "受信状態 —",
			}
		: micCount === 0
			? {
					color: STATUS_COLOR.yellow,
					label: "未割り当て",
					hint: "「編集：現在のゲーム」で卓を選んでください",
				}
			: state === "receiving"
				? {
						color: STATUS_COLOR.green,
						label: `受信中（${micCount}本）`,
						detail: `最終受信 ${sinceSec ? `${sinceSec}秒前` : "たった今"}`,
					}
				: {
						color: STATUS_COLOR.red,
						label: `メーター未着（${micCount}本）`,
						detail:
							sinceSec != null
								? `最終受信 ${sinceSec}秒前`
								: "まだ一度も受信していません",
						hint: `Windows ファイアウォールで UDP ${meterRecvPort} の受信が塞がれていないか確認してください`,
					};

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
					display: "grid",
					gap: 6,
				}}
			>
				<StatusRow title='接続' item={connection} />
				<StatusRow title='マイク' item={mic} />
			</div>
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
	const rows: Array<{kind: keyof DeckText; placeholder: string}> = [
		{kind: "runners", placeholder: "ch/1, ch/2, ..."},
		{kind: "commentators", placeholder: "ch/5, ..."},
		{kind: "games", placeholder: "ch/25, aux/1, ..."},
		{kind: "headsetBuses", placeholder: "1, 2, 3, 4"},
	];

	return (
		<details style={{marginTop: 6}} open>
			<summary style={{cursor: "pointer", fontSize: 13, opacity: 0.7}}>
				卓プリセット
			</summary>
			<div style={{marginTop: 8, fontSize: 12, opacity: 0.7}}>
				WINGのストリップを ch/1 (ch 1〜40) や aux/1 (aux 1〜8)
				のようにカンマ区切りで入力。数字だけなら ch。
				HSバスは、ヘッドセットに送るバス (1〜16)
				を「走者」のマイクと同じ順に入力。席のタブレットから音量を変えるのに使う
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
									{deckRowLabels[r.kind]}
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

// 個別ミックスのフェーダーを初期化するときの音量の設定。
const MixInitSettings = ({
	text,
	edit,
	invalid,
	onChange,
}: {
	text: MixInitText;
	edit: boolean;
	// エラーのある入力欄
	invalid: ReadonlySet<string>;
	onChange: (text: MixInitText) => void;
}) => (
	<details style={{marginTop: 12}} open>
		<summary style={{cursor: "pointer", fontSize: 13, opacity: 0.7}}>
			フェーダー初期化の音量
		</summary>
		<div style={{marginTop: 8, fontSize: 12, opacity: 0.7}}>
			「編集：現在/次のゲーム」の「フェーダー初期化」で、席のヘッドセットに送る音量
		</div>
		<div
			style={{
				display: "grid",
				gridTemplateColumns: "1fr 1fr",
				gap: 8,
				marginTop: 6,
			}}
		>
			{mixInitRows.map(({key, label}) => (
				<div key={key}>
					<label style={labelStyle}>{label}</label>
					<input
						type='text'
						inputMode='decimal'
						aria-label={label}
						value={text[key]}
						disabled={!edit}
						aria-invalid={invalid.has(`mixInit.${key}`)}
						style={inputStyle(invalid.has(`mixInit.${key}`))}
						onChange={(e) => onChange({...text, [key]: e.currentTarget.value})}
					/>
				</div>
			))}
		</div>
	</details>
);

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
	const [crowdText, setCrowdText] = useState("");
	const [mixInitText, setMixInitText] = useState<MixInitText>(mixInitToText());
	// 確定に失敗したら、直るまで入力のエラーを出し続ける
	const [showErrors, setShowErrors] = useState(false);
	const fadeErrors = edit && showErrors ? parseFade(fadeText).errors : [];
	const deckErrors = edit && showErrors ? parseDecks(decksText).errors : [];
	const mixInitErrors =
		edit && showErrors ? parseMixInit(mixInitText).errors : [];
	const crowdErrors = edit && showErrors ? parseCrowd(crowdText).errors : [];
	const inputErrors: Array<{field: string; message: string}> = [
		...fadeErrors,
		...deckErrors,
		...crowdErrors,
		...mixInitErrors,
	];

	// 非編集中は replicant の最新値をドラフトに同期する。
	// 編集中は外部更新でドラフトを上書きしない。
	useEffect(() => {
		if (!edit) {
			setDraft(config ?? {});
			setDecksText(decksToText(config?.decks));
			setFadeText(fadeToText(config?.sceneFade));
			setMixInitText(mixInitToText(config));
			setCrowdText(fmtCsv(config?.crowdStrips));
		}
	}, [config, edit]);

	const patch = (p: Partial<AudioConfig>) => setDraft((d) => ({...d, ...p}));
	const setText = (d: "A" | "B", kind: keyof DeckText, value: string) =>
		setDecksText((t) => ({...t, [d]: {...t[d], [kind]: value}}));

	const confirm = () => {
		const {value: sceneFade} = parseFade(fadeText);
		const {value: decks} = parseDecks(decksText);
		const {value: personalMixInit} = parseMixInit(mixInitText);
		const {value: crowdStrips} = parseCrowd(crowdText);
		if (!sceneFade || !decks || !crowdStrips || !personalMixInit) {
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
			crowdStrips,
			personalMixInit,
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
		setMixInitText(mixInitToText(config));
		setCrowdText(fmtCsv(config?.crowdStrips));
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
			<DeckTemplates
				readDecks={config?.decks}
				decksText={decksText}
				edit={edit}
				invalid={new Set(deckErrors.map((e) => e.field))}
				onText={setText}
			/>
			<div style={{marginTop: 12}}>
				<label style={labelStyle} htmlFor='crowd-strips'>
					会場の拍手 (L, R・両卓共通)
				</label>
				<input
					id='crowd-strips'
					type='text'
					value={edit ? crowdText : fmtCsv(config?.crowdStrips)}
					disabled={!edit}
					placeholder='ch/10, ch/11'
					aria-invalid={crowdErrors.length > 0}
					style={inputStyle(crowdErrors.length > 0)}
					onChange={(e) => setCrowdText(e.currentTarget.value)}
				/>
			</div>
			<MixInitSettings
				text={edit ? mixInitText : mixInitToText(config)}
				edit={edit}
				invalid={new Set(mixInitErrors.map((e) => e.field))}
				onChange={setMixInitText}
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
