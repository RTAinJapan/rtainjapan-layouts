import {useEffect, useState} from "react";
import {createDefaultConfig, newId, normalizeConfig} from "../../shared/config";
import {
	STRIP_COUNT,
	STRIP_LABEL,
	stripKey,
	type AppConfig,
	type ColumnDef,
	type DestKind,
	type RowDef,
	type SourceKind,
} from "../../shared/types";
import {discover, saveConfig, useAppState} from "../store";

type Tab = "connection" | "rows" | "columns" | "display" | "json";

const TABS: Array<[Tab, string]> = [
	["connection", "接続"],
	["rows", "出力先 (縦)"],
	["columns", "入力 (横)"],
	["display", "表示"],
	["json", "JSON"],
];

export const Settings = ({
	config,
	onClose,
}: {
	config: AppConfig;
	onClose: () => void;
}) => {
	const [draft, setDraft] = useState<AppConfig>(config);
	const [tab, setTab] = useState<Tab>(
		config.wing.address ? "rows" : "connection",
	);
	const configError = useAppState((s) => s.configError);
	const dirty = JSON.stringify(draft) !== JSON.stringify(config);

	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "Escape" && !dirty) onClose();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [dirty, onClose]);

	const save = () => {
		saveConfig(normalizeConfig(draft));
		onClose();
	};

	return (
		<div className='modal-backdrop'>
			<div className='modal' role='dialog' aria-label='設定'>
				<div className='modal-head'>
					<h2>設定</h2>
					<nav className='tabs'>
						{TABS.map(([id, label]) => (
							<button
								type='button'
								key={id}
								className={tab === id ? "tab active" : "tab"}
								onClick={() => setTab(id)}
							>
								{label}
							</button>
						))}
					</nav>
				</div>
				<div className='modal-body'>
					{tab === "connection" && (
						<ConnectionTab draft={draft} setDraft={setDraft} />
					)}
					{tab === "rows" && (
						<ListEditor<RowDef>
							items={draft.rows}
							kinds={["bus", "main", "mtx"]}
							idPrefix='r-'
							onChange={(rows) => setDraft({...draft, rows})}
							help='縦に並べる出力先です。会場PA・配信・各走者のモニター (バス) などを登録します。'
						/>
					)}
					{tab === "columns" && (
						<ListEditor<ColumnDef>
							items={draft.columns}
							kinds={["ch", "aux", "bus", "main"]}
							idPrefix='c-'
							onChange={(columns) => setDraft({...draft, columns})}
							help='横に並べる入力です。走者マイク・ゲーム音・観客席マイクなどのチャンネルを登録します。バスを入れると「バス→バス」「バス→メイン/マトリクス」の経路も確認できます。'
						/>
					)}
					{tab === "display" && (
						<DisplayTab draft={draft} setDraft={setDraft} />
					)}
					{tab === "json" && <JsonTab draft={draft} setDraft={setDraft} />}
				</div>
				<div className='modal-foot'>
					{configError && <span className='status-error'>{configError}</span>}
					<div className='topbar-spacer' />
					<button type='button' onClick={onClose}>
						{dirty ? "破棄して閉じる" : "閉じる"}
					</button>
					<button
						type='button'
						className='primary'
						disabled={!dirty}
						onClick={save}
					>
						保存
					</button>
				</div>
			</div>
		</div>
	);
};

type DraftProps = {
	draft: AppConfig;
	setDraft: (c: AppConfig) => void;
};

const NumberField = ({
	label,
	value,
	onChange,
	min,
	max,
	note,
}: {
	label: string;
	value: number;
	onChange: (v: number) => void;
	min?: number;
	max?: number;
	note?: string;
}) => (
	<label className='field'>
		<span className='field-label'>{label}</span>
		<input
			type='number'
			value={value}
			min={min}
			max={max}
			onChange={(e) => {
				const n = Number(e.target.value);
				if (Number.isFinite(n)) onChange(n);
			}}
		/>
		{note && <span className='field-note'>{note}</span>}
	</label>
);

const ConnectionTab = ({draft, setDraft}: DraftProps) => {
	const discovery = useAppState((s) => s.discovery);
	const w = draft.wing;
	const setWing = (patch: Partial<AppConfig["wing"]>) =>
		setDraft({...draft, wing: {...w, ...patch}});
	const setServer = (patch: Partial<AppConfig["server"]>) =>
		setDraft({...draft, server: {...draft.server, ...patch}});

	return (
		<div className='form'>
			<section>
				<h3>WING</h3>
				<div className='field-row align-end'>
					<label className='field'>
						<span className='field-label'>IP アドレス</span>
						<input
							type='text'
							value={w.address}
							placeholder='例: 192.168.1.71'
							onChange={(e) => setWing({address: e.target.value.trim()})}
						/>
					</label>
					<button
						type='button'
						onClick={discover}
						disabled={discovery?.running}
					>
						{discovery?.running ? "検索中…" : "LAN から探す"}
					</button>
				</div>
				{discovery && !discovery.running && (
					<div className='discovery'>
						{discovery.consoles.length === 0 ? (
							<span className='field-note'>
								見つかりませんでした
								{discovery.error ? ` (${discovery.error})` : ""}
								。同じネットワークにいるか、ファイアウォールを確認してください。
							</span>
						) : (
							discovery.consoles.map((c) => (
								<button
									type='button'
									key={c.ip}
									className='discovery-item'
									onClick={() => setWing({address: c.ip})}
								>
									{c.ip} — {c.name} ({c.model}, fw {c.firmware})
								</button>
							))
						)}
					</div>
				)}
				<div className='field-row'>
					<NumberField
						label='OSC ポート (UDP)'
						value={w.oscPort}
						onChange={(oscPort) => setWing({oscPort})}
					/>
					<NumberField
						label='ネイティブ ポート (TCP)'
						value={w.tcpPort}
						onChange={(tcpPort) => setWing({tcpPort})}
					/>
					<NumberField
						label='メーター受信ポート (UDP)'
						value={w.meterPort}
						onChange={(meterPort) => setWing({meterPort})}
						note='nodecg (既定 14135) と同じ PC で動かすときは別の番号に'
					/>
				</div>
				<div className='field-row'>
					<NumberField
						label='センド設定の取得周期 (ms)'
						value={w.pollIntervalMs}
						min={200}
						onChange={(pollIntervalMs) => setWing({pollIntervalMs})}
					/>
					<NumberField
						label='ミュート / フェーダーの取得周期 (ms)'
						value={w.fastPollIntervalMs}
						min={100}
						onChange={(fastPollIntervalMs) => setWing({fastPollIntervalMs})}
					/>
				</div>
				<label className='check'>
					<input
						type='checkbox'
						checked={w.useEventSubscription}
						onChange={(e) => setWing({useEventSubscription: e.target.checked})}
					/>
					OSC イベント購読 (/*S) で変更を即時反映する
				</label>
				<p className='field-note warn'>
					WING の OSC 購読は「最後に購読したアプリ 1
					つ」にしか届きません。他に購読を使うツールが同じ WING
					に繋がっていると互いに奪い合うため、通常は OFF (ポーリングのみ)
					を推奨します。
				</p>
			</section>
			<section>
				<h3>画面サーバ</h3>
				<div className='field-row'>
					<NumberField
						label='HTTP ポート'
						value={draft.server.port}
						onChange={(port) => setServer({port})}
					/>
					<label className='check'>
						<input
							type='checkbox'
							checked={draft.server.lanAccess}
							onChange={(e) => setServer({lanAccess: e.target.checked})}
						/>
						同じ LAN の別端末のブラウザからも見られるようにする
					</label>
				</div>
				<p className='field-note'>
					画面サーバの設定はアプリの再起動後に反映されます。
				</p>
			</section>
		</div>
	);
};

const DisplayTab = ({draft, setDraft}: DraftProps) => {
	const d = draft.display;
	const set = (patch: Partial<AppConfig["display"]>) =>
		setDraft({...draft, display: {...d, ...patch}});
	return (
		<div className='form'>
			<div className='field-row'>
				<NumberField
					label='「音が流れている」と光らせる閾値 (dBFS)'
					value={d.signalThresholdDb}
					max={0}
					min={-90}
					onChange={(signalThresholdDb) => set({signalThresholdDb})}
					note='推定流入レベル (入力メーター + センドレベル) がこれ以上でセルが光ります'
				/>
				<NumberField
					label='セルの幅 (px)'
					value={d.cellWidth}
					min={40}
					max={200}
					onChange={(cellWidth) => set({cellWidth})}
				/>
			</div>
		</div>
	);
};

type ListItem = RowDef | ColumnDef;

function ListEditor<T extends ListItem>({
	items,
	kinds,
	idPrefix,
	onChange,
	help,
}: {
	items: T[];
	kinds: Array<T["kind"]>;
	idPrefix: string;
	onChange: (items: T[]) => void;
	help: string;
}) {
	const strips = useAppState((s) => s.strips);
	const [bulk, setBulk] = useState({
		kind: kinds[0] as T["kind"],
		from: 1,
		to: 4,
		group: "",
	});

	const update = (i: number, patch: Partial<ListItem>) => {
		const next = [...items];
		const merged = {...next[i]!, ...patch} as T;
		merged.index = Math.min(
			STRIP_COUNT[merged.kind],
			Math.max(1, Math.round(merged.index) || 1),
		);
		next[i] = merged;
		onChange(next);
	};
	const move = (i: number, d: number) => {
		const j = i + d;
		if (j < 0 || j >= items.length) return;
		const next = [...items];
		[next[i], next[j]] = [next[j]!, next[i]!];
		onChange(next);
	};
	const remove = (i: number) => onChange(items.filter((_, k) => k !== i));
	const add = (kind: T["kind"], index: number, group: string) =>
		({id: newId(idPrefix), kind, index, label: "", group} as T);

	const addOne = () => {
		const last = items[items.length - 1];
		const kind = (last?.kind ?? kinds[0]) as T["kind"];
		const index = Math.min(STRIP_COUNT[kind], (last?.index ?? 0) + 1);
		onChange([...items, add(kind, index, last?.group ?? "")]);
	};
	const addBulk = () => {
		const max = STRIP_COUNT[bulk.kind];
		const from = Math.max(1, Math.min(max, bulk.from));
		const to = Math.max(from, Math.min(max, bulk.to));
		const added: T[] = [];
		for (let i = from; i <= to; i++) added.push(add(bulk.kind, i, bulk.group));
		onChange([...items, ...added]);
	};

	return (
		<div className='list-editor'>
			<p className='field-note'>{help}</p>
			<table className='list-table'>
				<thead>
					<tr>
						<th>グループ</th>
						<th>表示名</th>
						<th>種別</th>
						<th>番号</th>
						<th>WING 上の名前</th>
						<th />
					</tr>
				</thead>
				<tbody>
					{items.map((it, i) => {
						const wingName = strips[stripKey(it.kind, it.index)]?.name;
						return (
							<tr key={it.id}>
								<td>
									<input
										type='text'
										value={it.group}
										onChange={(e) => update(i, {group: e.target.value})}
									/>
								</td>
								<td>
									<input
										type='text'
										value={it.label}
										placeholder={wingName || "(WING の名前を使う)"}
										onChange={(e) => update(i, {label: e.target.value})}
									/>
								</td>
								<td>
									<select
										value={it.kind}
										onChange={(e) =>
											update(i, {kind: e.target.value as SourceKind & DestKind})
										}
									>
										{kinds.map((k) => (
											<option key={k} value={k}>
												{STRIP_LABEL[k]}
											</option>
										))}
									</select>
								</td>
								<td>
									<input
										type='number'
										className='num'
										min={1}
										max={STRIP_COUNT[it.kind]}
										value={it.index}
										onChange={(e) => update(i, {index: Number(e.target.value)})}
									/>
								</td>
								<td className='wing-name'>{wingName ?? "—"}</td>
								<td className='row-actions'>
									<button
										type='button'
										onClick={() => move(i, -1)}
										title='上へ'
									>
										↑
									</button>
									<button type='button' onClick={() => move(i, 1)} title='下へ'>
										↓
									</button>
									<button type='button' onClick={() => remove(i)} title='削除'>
										✕
									</button>
								</td>
							</tr>
						);
					})}
				</tbody>
			</table>
			<div className='field-row'>
				<button type='button' onClick={addOne}>
					1 行追加
				</button>
				<span className='bulk'>
					まとめて追加:
					<select
						value={bulk.kind}
						onChange={(e) =>
							setBulk({...bulk, kind: e.target.value as T["kind"]})
						}
					>
						{kinds.map((k) => (
							<option key={k} value={k}>
								{STRIP_LABEL[k]}
							</option>
						))}
					</select>
					<input
						type='number'
						className='num'
						value={bulk.from}
						onChange={(e) => setBulk({...bulk, from: Number(e.target.value)})}
					/>
					〜
					<input
						type='number'
						className='num'
						value={bulk.to}
						onChange={(e) => setBulk({...bulk, to: Number(e.target.value)})}
					/>
					<input
						type='text'
						placeholder='グループ名'
						value={bulk.group}
						onChange={(e) => setBulk({...bulk, group: e.target.value})}
					/>
					<button type='button' onClick={addBulk}>
						追加
					</button>
				</span>
			</div>
		</div>
	);
}

const JsonTab = ({draft, setDraft}: DraftProps) => {
	const [text, setText] = useState(() => JSON.stringify(draft, null, 2));
	const [error, setError] = useState("");

	useEffect(() => {
		setText(JSON.stringify(draft, null, 2));
	}, [draft]);

	const apply = () => {
		try {
			setDraft(normalizeConfig(JSON.parse(text)));
			setError("");
		} catch (err) {
			setError((err as Error).message);
		}
	};
	const download = () => {
		const blob = new Blob([JSON.stringify(draft, null, "\t")], {
			type: "application/json",
		});
		const a = document.createElement("a");
		a.href = URL.createObjectURL(blob);
		a.download = "wing-routing-monitor.json";
		a.click();
		URL.revokeObjectURL(a.href);
	};
	const upload = (file: File) => {
		file
			.text()
			.then((t) => {
				setDraft(normalizeConfig(JSON.parse(t)));
				setError("");
			})
			.catch((err: Error) => setError(err.message));
	};

	return (
		<div className='form'>
			<p className='field-note'>
				レイアウトを JSON で書き出し /
				読み込みできます。読み込んだ内容は「保存」を押すまで反映されません。
			</p>
			<textarea
				className='json'
				value={text}
				spellCheck={false}
				onChange={(e) => setText(e.target.value)}
			/>
			{error && <p className='status-error'>{error}</p>}
			<div className='field-row'>
				<button type='button' onClick={apply}>
					上の JSON を反映
				</button>
				<button type='button' onClick={download}>
					ファイルに書き出し
				</button>
				<label className='file-button'>
					ファイルから読み込み
					<input
						type='file'
						accept='application/json,.json'
						onChange={(e) => {
							const f = e.target.files?.[0];
							if (f) upload(f);
							e.target.value = "";
						}}
					/>
				</label>
				<button
					type='button'
					onClick={() => {
						if (
							confirm("レイアウトを初期値に戻しますか? (接続設定は維持します)")
						) {
							const def = createDefaultConfig();
							setDraft({...draft, rows: def.rows, columns: def.columns});
						}
					}}
				>
					レイアウトを初期値に戻す
				</button>
			</div>
		</div>
	);
};
