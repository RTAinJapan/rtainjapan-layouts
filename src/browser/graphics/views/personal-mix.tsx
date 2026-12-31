// 席のタブレットで開く、個別ミックスの画面。
//
// 席 (A卓/B卓のヘッドセット1〜4) を選ぶと、そのヘッドセットに送る音量を、走者・解説の声と
// ゲーム音ごとに変えられる。配信の音量は変わらない。詳しくは docs/personal-mix.md を参照。

import "modern-normalize/modern-normalize.css";

import styled from "@emotion/styled";
import VolumeOff from "@mui/icons-material/VolumeOff";
import VolumeUp from "@mui/icons-material/VolumeUp";
import {type ReactNode, useEffect, useState} from "react";
import {
	DECKS,
	busOfSeat,
	seatsOfDeck,
	type Deck,
	type Seat,
} from "../../../extension/lib/personal-mix";
import type {AudioConfig} from "../../../nodecg/generated/audio-config";
import {render} from "../../render";
import {useReplicant} from "../../use-replicant";
import {Fader} from "../components/personal-mix/fader";
import {
	deckStateOf,
	loadSeat,
	personAtSeat,
	saveSeat,
	roleLabel,
	seatLabel,
	type DeckState,
	type Source,
	type SourceKind,
} from "../components/personal-mix/logic";
import {
	pageBackground,
	palette,
	panelBackground,
} from "../components/personal-mix/palette";

// 配信用の画面と違い、タブレットの幅に合わせて並べる
const viewport = document.createElement("meta");
viewport.name = "viewport";
viewport.content = "width=device-width, initial-scale=1";
document.head.append(viewport);

// 配信レイアウトと同じ書体。インターネットにつながらないタブレットでも表示が遅れないよう、
// google-fonts.css は使わず、読み込みを待たない形で必要な太さだけを足す
const font = document.createElement("link");
font.rel = "stylesheet";
font.href =
	"https://fonts.googleapis.com/css2?family=M+PLUS+1p:wght@500;800&display=swap";
document.head.append(font);

document.title = "個別ミックス";

const Page = styled.div({
	position: "fixed",
	inset: 0,
	display: "flex",
	flexDirection: "column",
	background: pageBackground,
	color: palette.text,
	fontWeight: 500,
	fontFamily:
		"'M PLUS 1p', 'Noto Sans JP', 'Hiragino Sans', 'Noto Sans CJK JP', 'Yu Gothic UI', sans-serif",
	userSelect: "none",
	WebkitUserSelect: "none",
	WebkitTouchCallout: "none",
	WebkitTapHighlightColor: "transparent",
});

const Header = styled.header({
	display: "flex",
	alignItems: "center",
	gap: 20,
	padding: "12px 20px",
});

const Button = styled.button({
	font: "inherit",
	color: "inherit",
	background: palette.panelTop,
	border: `2px solid ${palette.frame}`,
	borderRadius: 6,
	minHeight: 48,
	padding: "8px 16px",
	cursor: "pointer",
	touchAction: "manipulation",
	"&:disabled": {opacity: 0.4, cursor: "default"},
	"&:focus-visible": {outline: `2px solid ${palette.accent}`, outlineOffset: 3},
});

const Ellipsis = styled.div({
	overflow: "hidden",
	textOverflow: "ellipsis",
	whiteSpace: "nowrap",
	lineHeight: 1.4,
});

const Notice = styled.div({
	flex: 1,
	display: "grid",
	placeContent: "center",
	gap: 12,
	padding: 24,
	textAlign: "center",
	fontSize: 22,
	lineHeight: 1.6,
});

const Warning = styled.div({
	marginBottom: 12,
	padding: "10px 20px",
	color: palette.navy,
	background: palette.accent,
	fontSize: 18,
	fontWeight: 800,
});

const WHICH_LABEL = {current: "現在のゲーム", next: "次のゲーム"};

const GROUPS: Array<{kind: SourceKind; label: string}> = [
	{kind: "runner", label: "走者"},
	{kind: "commentator", label: "解説"},
	{kind: "game", label: "ゲーム"},
	{kind: "crowd", label: "会場"},
];

// nodecg のサーバーとつながっているか
const useServerConnected = () => {
	const [connected, setConnected] = useState(nodecg.socket.connected);
	useEffect(() => {
		const onConnect = () => setConnected(true);
		const onDisconnect = () => setConnected(false);
		nodecg.socket.on("connect", onConnect);
		nodecg.socket.on("disconnect", onDisconnect);
		setConnected(nodecg.socket.connected);
		return () => {
			nodecg.socket.off("connect", onConnect);
			nodecg.socket.off("disconnect", onDisconnect);
		};
	}, []);
	return connected;
};

const SeatPicker = ({
	config,
	decks,
	selected,
	onSelect,
	onCancel,
}: {
	config: AudioConfig;
	decks: Record<Deck, DeckState | null>;
	selected: Seat | null;
	onSelect: (seat: Seat) => void;
	onCancel: (() => void) | null;
}) => (
	<>
		<Header>
			<div style={{fontSize: 24, fontWeight: 800, flex: 1}}>
				このタブレットを置いている席を選んでください
			</div>
			{onCancel && <Button onClick={onCancel}>戻る</Button>}
		</Header>
		<div
			style={{
				flex: 1,
				minHeight: 0,
				overflowY: "auto",
				display: "grid",
				gridTemplateColumns: "1fr 1fr",
				alignContent: "start",
				gap: 32,
				padding: 20,
			}}
		>
			{DECKS.map((deck) => (
				<section key={deck} style={{minWidth: 0}}>
					<h2 style={{margin: 0, fontSize: 36, fontWeight: 800}}>{deck}卓</h2>
					<Ellipsis style={{color: palette.subtext, margin: "4px 0 16px"}}>
						{decks[deck]?.run.title ?? "ゲームが割り当てられていません"}
					</Ellipsis>
					<div style={{display: "grid", gap: 10}}>
						{seatsOfDeck(deck, config).map((seat) => {
							const hasBus = busOfSeat(config, seat) !== null;
							const person = personAtSeat(
								seat,
								config,
								decks[deck]?.sources ?? [],
							);
							const isSelected =
								selected?.deck === deck && selected.index === seat.index;
							return (
								<Button
									key={seat.index}
									disabled={!hasBus}
									aria-pressed={isSelected}
									onClick={() => onSelect(seat)}
									style={{
										display: "flex",
										alignItems: "center",
										gap: 16,
										minHeight: 64,
										textAlign: "left",
										...(isSelected
											? {background: palette.frame, color: palette.navy}
											: {}),
									}}
								>
									<span
										style={{
											fontSize: 22,
											fontWeight: 800,
											flexShrink: 0,
										}}
									>
										{seatLabel(seat)}
									</span>
									<Ellipsis style={{fontSize: 20}}>
										{!hasBus
											? "バスが未設定です"
											: person && (
													<>
														{roleLabel(person)} {person.name}
													</>
												)}
									</Ellipsis>
								</Button>
							);
						})}
					</div>
				</section>
			))}
		</div>
	</>
);

type Send = {db: number; on: boolean};

/**
 * フェーダーに出す値。L と R があれば、大きいほうのレベルを出し、どちらかが ON なら ON とする
 * (音が出ているのに消音中と出さないため)。まだ読めていない送りがあれば null
 */
const sendOf = (
	strips: string[],
	sends: Record<string, Send> | undefined,
): Send | null => {
	const found = strips.flatMap((strip) => sends?.[strip] ?? []);
	if (found.length === 0 || found.length < strips.length) return null;
	return {
		db: Math.max(...found.map((s) => s.db)),
		on: found.some((s) => s.on),
	};
};

// 配信レイアウトの名前の枠に合わせた名札
const NamePlate = styled.div({
	width: "100%",
	height: 66,
	display: "flex",
	flexDirection: "column",
	justifyContent: "center",
	padding: "2px 4px",
	border: `1px solid ${palette.outline}`,
	borderRadius: 4,
	textAlign: "center",
	overflow: "hidden",
});

const Strip = ({
	seat,
	source,
	groupLabel,
	isSelf,
	send,
	disabled,
}: {
	seat: Seat;
	source: Source;
	groupLabel: string;
	isSelf: boolean;
	send: Send | null;
	disabled: boolean;
}) => {
	const {strips} = source;
	const set = (patch: {db?: number; on?: boolean}) => {
		for (const strip of strips) {
			void nodecg.sendMessage("personalMix:set", {seat, strip, ...patch});
		}
	};
	const muted = send !== null && !send.on;
	// 走者とゲームに同じ名前が並ぶので、読み上げでは区別できるようにする
	const label = `${groupLabel} ${source.name}`;
	return (
		<div
			style={{
				flex: "1 1 0",
				minWidth: 74,
				maxWidth: 136,
				display: "flex",
				flexDirection: "column",
				alignItems: "center",
				gap: 12,
			}}
		>
			<Fader
				label={label}
				db={send?.db ?? null}
				muted={muted}
				disabled={disabled}
				onChange={(db) => set({db})}
			/>
			<NamePlate
				style={
					isSelf
						? {background: palette.frame, color: palette.navy}
						: strips.length === 0
							? {borderStyle: "dashed"}
							: {}
				}
			>
				<div
					style={{
						fontSize: 15,
						fontWeight: 800,
						lineHeight: 1.25,
						overflowWrap: "anywhere",
						display: "-webkit-box",
						WebkitBoxOrient: "vertical",
						WebkitLineClamp: 2,
						overflow: "hidden",
					}}
				>
					{source.name}
				</div>
				{(isSelf || strips.length === 0) && (
					<div
						style={{
							flexShrink: 0,
							fontSize: 12,
							lineHeight: 1.4,
							whiteSpace: "nowrap",
						}}
					>
						{strips.length === 0 ? "未割り当て" : "自分"}
					</div>
				)}
			</NamePlate>
			<Button
				aria-pressed={muted}
				aria-label={`${label}をミュート`}
				disabled={disabled || send === null}
				onClick={() => set({on: muted})}
				style={{
					display: "grid",
					placeItems: "center",
					width: "100%",
					minHeight: 56,
					padding: 0,
					...(muted
						? {background: palette.mute, borderColor: palette.mute}
						: {background: "transparent", borderColor: palette.outline}),
				}}
			>
				{muted ? (
					<VolumeOff style={{fontSize: 34}} />
				) : (
					<VolumeUp style={{fontSize: 34}} />
				)}
			</Button>
		</div>
	);
};

const Mixer = ({
	seat,
	config,
	state,
	serverConnected,
	onChangeSeat,
}: {
	seat: Seat;
	config: AudioConfig;
	state: DeckState | null;
	serverConnected: boolean;
	onChangeSeat: () => void;
}) => {
	const mix = useReplicant("personal-mix");
	const wingConnected = useReplicant("audio-status")?.connected ?? false;
	const bus = busOfSeat(config, seat);
	const self = state && personAtSeat(seat, config, state.sources);

	let warning: string | null = null;
	if (!serverConnected) {
		warning = "サーバーとの接続が切れました。再接続しています…";
	} else if (!wingConnected) {
		warning = "音声卓とつながっていません。スタッフに知らせてください";
	}

	let body: ReactNode;
	if (bus === null) {
		body = (
			<Notice>
				この席のバスが設定されていません。スタッフに知らせてください
			</Notice>
		);
	} else if (!state) {
		body = (
			<Notice>
				<div>{seat.deck}卓のゲームは、まだ準備されていません</div>
				<div style={{fontSize: 18, color: palette.subtext}}>
					準備ができると、ここにフェーダーが出ます
				</div>
			</Notice>
		);
	} else {
		const groups = GROUPS.map((group) => ({
			...group,
			sources: state.sources.filter((s) => s.kind === group.kind),
		})).filter(({sources}) => sources.length > 0);
		body = (
			<main
				style={{
					flex: 1,
					minHeight: 0,
					display: "flex",
					justifyContent: "safe center",
					padding: "0 16px 16px",
					overflowX: "auto",
				}}
			>
				<div
					style={{
						flex: "0 1 auto",
						width: "100%",
						// フェーダーが少ないときに間延びさせない
						maxWidth: state.sources.length * 144 + groups.length * 32,
						minWidth: "min-content",
						display: "flex",
						padding: "14px 0",
						border: `2px solid ${palette.frame}`,
						borderRadius: 6,
						background: panelBackground,
					}}
				>
					{groups.map(({kind, label, sources}, i) => (
						<section
							key={kind}
							style={{
								// 並んだフェーダーの幅がどのまとまりでも同じになるようにする
								flex: `${sources.length} 1 0`,
								display: "flex",
								flexDirection: "column",
								gap: 14,
								padding: "0 10px",
								borderLeft: i === 0 ? undefined : `3px solid ${palette.accent}`,
							}}
						>
							<h2
								style={{
									margin: 0,
									fontSize: 18,
									fontWeight: 800,
									lineHeight: 1.2,
									textAlign: "center",
								}}
							>
								{label}
							</h2>
							<div
								style={{
									flex: 1,
									minHeight: 0,
									display: "flex",
									justifyContent: "center",
									gap: 8,
								}}
							>
								{sources.map((source) => (
									<Strip
										// 音の割り当てが変わったら、動かしている途中の操作を引き継がない
										key={`${state.run.pk}-${source.index}-${source.strips.join()}`}
										seat={seat}
										source={source}
										groupLabel={label}
										isSelf={source === self}
										send={sendOf(source.strips, mix?.[bus])}
										disabled={!serverConnected || !wingConnected}
									/>
								))}
							</div>
						</section>
					))}
				</div>
			</main>
		);
	}

	return (
		<>
			<Header>
				<div style={{fontSize: 32, fontWeight: 800, whiteSpace: "nowrap"}}>
					{seat.deck}卓 {seatLabel(seat)}
				</div>
				<div style={{flex: 1, minWidth: 0}}>
					<Ellipsis style={{fontSize: 22, fontWeight: 800}}>
						{self && (
							<>
								{roleLabel(self)} {self.name}
							</>
						)}
					</Ellipsis>
					{state && (
						<Ellipsis style={{fontSize: 16, color: palette.subtext}}>
							{WHICH_LABEL[state.which]}: {state.run.title}
						</Ellipsis>
					)}
				</div>
				<Button onClick={onChangeSeat} style={{flexShrink: 0}}>
					席を変更
				</Button>
			</Header>
			{warning && <Warning role='alert'>{warning}</Warning>}
			{body}
		</>
	);
};

const App = () => {
	const config = useReplicant("audio-config");
	const assignment = useReplicant("audio-assignment");
	const currentRun = useReplicant("current-run");
	const nextRun = useReplicant("next-run");
	const serverConnected = useServerConnected();
	const [seat, setSeat] = useState(loadSeat);
	const [picking, setPicking] = useState(false);

	if (!config || !assignment) {
		return (
			<Page>
				<Notice>読み込んでいます…</Notice>
			</Page>
		);
	}

	const stateOf = (deck: Deck) =>
		deckStateOf(deck, config, assignment, currentRun, nextRun);

	return (
		<Page>
			{!seat || picking ? (
				<SeatPicker
					config={config}
					decks={{A: stateOf("A"), B: stateOf("B")}}
					selected={seat}
					onSelect={(next) => {
						saveSeat(next);
						setSeat(next);
						setPicking(false);
					}}
					onCancel={seat ? () => setPicking(false) : null}
				/>
			) : (
				<Mixer
					// 席を変えたら、前の席での操作を引き継がない
					key={`${seat.deck}-${seat.index}`}
					seat={seat}
					config={config}
					state={stateOf(seat.deck)}
					serverConnected={serverConnected}
					onChangeSeat={() => setPicking(true)}
				/>
			)}
		</Page>
	);
};

render(<App />);
