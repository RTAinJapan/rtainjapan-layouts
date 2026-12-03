import {memo, useLayoutEffect, useMemo, useRef} from "react";
import {
	dbToFader,
	estimateFlowDb,
	formatDb,
	isEffectivelyMuted,
	resolveSend,
	type SendInfo,
} from "../../shared/routing";
import {
	STRIP_LABEL,
	stripKey,
	type AppConfig,
	type ColumnDef,
	type RowDef,
	type StripState,
} from "../../shared/types";
import {getMeter, meterPos, usePainter} from "../meters";
import {HMeter, MuteBadge, VMeter, faderText, wingColor} from "./widgets";

type Strips = Record<string, StripState>;

const groupSpans = <T extends {group: string}>(items: T[]) => {
	const spans: Array<{group: string; count: number}> = [];
	for (const it of items) {
		const last = spans[spans.length - 1];
		if (last && last.group === it.group) last.count++;
		else spans.push({group: it.group, count: 1});
	}
	return spans;
};

const stripTitle = (
	def: {kind: keyof typeof STRIP_LABEL; index: number},
	s?: StripState,
) => `${STRIP_LABEL[def.kind]} ${def.index}${s?.name ? ` (${s.name})` : ""}`;

export const Matrix = ({
	config,
	strips,
}: {
	config: AppConfig;
	strips: Strips;
}) => {
	const {rows, columns, display} = config;
	const colSpans = useMemo(() => groupSpans(columns), [columns]);
	const hasColGroups = colSpans.some((g) => g.group !== "");
	const cw = display.cellWidth;

	return (
		<div className='matrix-scroll'>
			<table className='matrix' style={{["--cell-w" as string]: `${cw}px`}}>
				<thead>
					{hasColGroups && (
						<tr className='col-groups'>
							<th className='corner corner-top' />
							{colSpans.map((g, i) => (
								<th key={i} colSpan={g.count} className='col-group'>
									<span>{g.group}</span>
								</th>
							))}
						</tr>
					)}
					<tr className={hasColGroups ? "col-heads with-groups" : "col-heads"}>
						<th className='corner'>
							<div className='corner-label'>
								<span>入力 →</span>
								<span>↓ 出力先</span>
							</div>
						</th>
						{columns.map((c) => (
							<ColumnHeader
								key={c.id}
								def={c}
								strip={strips[stripKey(c.kind, c.index)]}
							/>
						))}
					</tr>
				</thead>
				<tbody>
					{rows.map((r, i) => {
						const newGroup = r.group !== "" && r.group !== rows[i - 1]?.group;
						return (
							<MatrixRow
								key={r.id}
								def={r}
								columns={columns}
								strips={strips}
								threshold={display.signalThresholdDb}
								groupLabel={newGroup ? r.group : null}
							/>
						);
					})}
				</tbody>
			</table>
			{rows.length === 0 || columns.length === 0 ? (
				<p className='empty-hint'>
					右上の「設定」から出力先 (行) と入力 (列) を追加してください。
				</p>
			) : null}
		</div>
	);
};

const ColumnHeader = memo(function ColumnHeader({
	def,
	strip,
}: {
	def: ColumnDef;
	strip: StripState | undefined;
}) {
	const muted = isEffectivelyMuted(strip);
	const label = def.label || strip?.name || "";
	const showWingName = def.label && strip?.name && strip.name !== def.label;
	return (
		<th
			className={`col-head ${muted ? "is-muted" : ""} ${
				strip ? "" : "is-unknown"
			}`}
			title={stripTitle(def, strip)}
		>
			<div
				className='strip-color'
				style={{background: wingColor(strip?.color)}}
			/>
			<div className='col-head-body'>
				<div className='col-label'>{label || " "}</div>
				<div className='col-sub'>
					{STRIP_LABEL[def.kind]}
					{def.index}
					{showWingName ? ` ${strip.name}` : ""}
				</div>
				<VMeter
					meterKey={stripKey(def.kind, def.index)}
					faderDb={strip ? strip.effFader ?? strip.fader : null}
				/>
				<div className='col-foot'>
					<span className='fader-db'>{faderText(strip)}</span>
					<MuteBadge strip={strip} />
				</div>
			</div>
		</th>
	);
});

const MatrixRow = memo(
	function MatrixRow({
		def,
		columns,
		strips,
		threshold,
		groupLabel,
	}: {
		def: RowDef;
		columns: ColumnDef[];
		strips: Strips;
		threshold: number;
		groupLabel: string | null;
	}) {
		const dst = strips[stripKey(def.kind, def.index)];
		const muted = isEffectivelyMuted(dst);
		const label = def.label || dst?.name || "";
		const showWingName = def.label && dst?.name && dst.name !== def.label;
		return (
			<>
				{groupLabel !== null && (
					<tr className='row-group'>
						<th className='row-group-label'>{groupLabel}</th>
						<td colSpan={columns.length} />
					</tr>
				)}
				<tr className={`mrow ${muted ? "is-muted" : ""}`}>
					<th className='row-head' title={stripTitle(def, dst)}>
						<div
							className='strip-color-v'
							style={{background: wingColor(dst?.color)}}
						/>
						<div className='row-head-body'>
							<div className='row-title'>
								<span className='row-label'>{label}</span>
								<MuteBadge strip={dst} />
							</div>
							<div className='row-sub'>
								<span>
									{STRIP_LABEL[def.kind]}
									{def.index}
									{showWingName ? ` ${dst.name}` : ""}
								</span>
								<span className='fader-db'>{faderText(dst)} dB</span>
							</div>
							<HMeter meterKey={stripKey(def.kind, def.index)} />
						</div>
					</th>
					{columns.map((c) => {
						const src = strips[stripKey(c.kind, c.index)];
						const send = resolveSend(src, c.kind, c.index, def.kind, def.index);
						return (
							<Cell
								key={c.id}
								send={send}
								src={src}
								srcKey={stripKey(c.kind, c.index)}
								threshold={threshold}
								title={`${stripTitle(c, src)} → ${stripTitle(def, dst)}`}
							/>
						);
					})}
				</tr>
			</>
		);
	},
	// strips オブジェクトは毎回作り直されるが、この行に関係するストリップが同じなら再描画しない
	(a, b) => {
		if (
			a.def !== b.def ||
			a.columns !== b.columns ||
			a.threshold !== b.threshold ||
			a.groupLabel !== b.groupLabel
		) {
			return false;
		}
		const dk = stripKey(a.def.kind, a.def.index);
		if (a.strips[dk] !== b.strips[dk]) return false;
		return a.columns.every((c) => {
			const k = stripKey(c.kind, c.index);
			return a.strips[k] === b.strips[k];
		});
	},
);

const sendTitle = (title: string, send: SendInfo, src?: StripState) => {
	if (!send.possible) return `${title}\nこの組み合わせの経路はありません`;
	if (!send.known) return `${title}\n(まだ WING から値を取得していません)`;
	const lines = [
		title,
		`センド: ${send.on ? "ON" : "OFF"} / ${formatDb(send.level)} dB${
			send.tap ? ` / ${send.tap}` : ""
		}`,
	];
	if (send.preAlwaysOn) lines.push("pre always on (ミュートでも送られる)");
	if (isEffectivelyMuted(src)) lines.push("入力側がミュート中");
	return lines.join("\n");
};

const Cell = memo(function Cell({
	send,
	src,
	srcKey,
	threshold,
	title,
}: {
	send: SendInfo;
	src: StripState | undefined;
	srcKey: string;
	threshold: number;
	title: string;
}) {
	const ref = useRef<HTMLTableCellElement>(null);
	const barRef = useRef<HTMLDivElement>(null);
	const last = useRef({flow: -1, bar: -1});
	const srcMuted = isEffectivelyMuted(src);
	const blocked = srcMuted && !send.preAlwaysOn;
	// 再描画で DOM が差し替わり得るので、描画のたびにキャッシュを捨てて次フレームで書き直す
	useLayoutEffect(() => {
		last.current = {flow: -1, bar: -1};
	});

	usePainter(() => {
		const el = ref.current;
		if (!el || !send.active) return;
		const db = estimateFlowDb(src, getMeter(srcKey), send);
		// 閾値以上で 0.35〜1.0 の強さで光らせる
		const flow =
			db === null || db < threshold
				? 0
				: Math.min(
						1,
						0.35 + (0.65 * (db - threshold)) / Math.max(1, -threshold),
				  );
		const bar = meterPos(db);
		const l = last.current;
		if (Math.abs(l.flow - flow) > 0.01) {
			el.style.setProperty("--flow", flow.toFixed(3));
			l.flow = flow;
		}
		if (barRef.current && Math.abs(l.bar - bar) > 0.005) {
			barRef.current.style.transform = `scaleY(${bar})`;
			l.bar = bar;
		}
	});

	if (!send.possible) {
		return <td className='cell cell-na' title={sendTitle(title, send)} />;
	}
	if (!send.known) {
		return (
			<td className='cell cell-unknown' title={sendTitle(title, send)}>
				?
			</td>
		);
	}
	if (!send.active) {
		return (
			<td className='cell cell-off' title={sendTitle(title, send, src)}>
				{send.on ? <span className='cell-off-lvl'>-∞</span> : null}
			</td>
		);
	}
	return (
		<td
			ref={ref}
			className={`cell cell-on ${blocked ? "is-blocked" : ""}`}
			title={sendTitle(title, send, src)}
			style={{["--src-color" as string]: wingColor(src?.color)}}
		>
			<div className='cell-flow-bar' ref={barRef} />
			<div className='cell-body'>
				<span className={`tap tap-${send.tap ?? "NA"}`}>
					{send.tap ?? ""}
					{send.preAlwaysOn ? "*" : ""}
				</span>
				<span className='cell-lvl'>{formatDb(send.level)}</span>
				{blocked && <span className='cell-muted'>MUTE</span>}
			</div>
			<div className='cell-level-bar'>
				<div style={{width: `${dbToFader(send.level) * 100}%`}} />
			</div>
		</td>
	);
});
