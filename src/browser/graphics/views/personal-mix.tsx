// 席のタブレットで開く、個別ミックスの画面。
//
// 席 (A卓/B卓のヘッドセット1〜4) を選ぶと、そのヘッドセットに送る音量を、走者・解説の声と
// ゲーム音ごとに変えられる。配信の音量は変わらない。詳しくは docs/personal-mix.md を参照。

import "modern-normalize/modern-normalize.css";

import styled from "@emotion/styled";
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
import {palette} from "../components/personal-mix/palette";

// 配信用の画面と違い、タブレットの幅に合わせて並べる
const viewport = document.createElement("meta");
viewport.name = "viewport";
viewport.content = "width=device-width, initial-scale=1";
document.head.append(viewport);
document.title = "個別ミックス";

const Page = styled.div({
	position: "fixed",
	inset: 0,
	display: "flex",
	flexDirection: "column",
	background: palette.background,
	color: palette.text,
	fontFamily:
		"'Noto Sans JP', 'Hiragino Sans', 'Noto Sans CJK JP', 'Yu Gothic UI', sans-serif",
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
	borderBottom: `1px solid ${palette.line}`,
});

const Button = styled.button({
	font: "inherit",
	color: "inherit",
	background: palette.panel,
	border: `1px solid ${palette.line}`,
	borderRadius: 10,
	minHeight: 48,
	padding: "8px 16px",
	cursor: "pointer",
	touchAction: "manipulation",
	"&:disabled": {opacity: 0.4, cursor: "default"},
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
	padding: "10px 20px",
	color: palette.warning,
	borderBottom: `1px solid ${palette.line}`,
	fontSize: 18,
	fontWeight: 600,
});

// 読み上げ用に名前のあとに付ける
const KIND_SUFFIX: Record<SourceKind, string> = {
	runner: "の声",
	commentator: "の声",
	game: "のゲーム音",
	crowd: "",
};

const WHICH_LABEL = {current: "現在のゲーム", next: "次のゲーム"};

const GROUPS: Array<{kind: SourceKind; label: string; color: string}> = [
	{kind: "runner", label: "走者の声", color: palette.runner},
	{kind: "commentator", label: "解説の声", color: palette.commentator},
	{kind: "game", label: "ゲーム音", color: palette.game},
	{kind: "crowd", label: "会場", color: palette.crowd},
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
			<div style={{fontSize: 24, fontWeight: 700, flex: 1}}>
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
					<h2 style={{margin: 0, fontSize: 36}}>{deck}卓</h2>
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
										...(isSelected ? {borderColor: palette.text} : {}),
									}}
								>
									<span
										style={{
											fontSize: 22,
											fontWeight: 700,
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
														<span style={{color: palette[person.kind]}}>
															{roleLabel(person)}
														</span>{" "}
														{person.name}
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

const Strip = ({
	seat,
	source,
	color,
	isSelf,
	send,
	disabled,
}: {
	seat: Seat;
	source: Source;
	color: string;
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
	const kindLabel = KIND_SUFFIX[source.kind];
	return (
		<div
			style={{
				flex: "1 1 0",
				minWidth: 64,
				maxWidth: 160,
				display: "flex",
				flexDirection: "column",
				alignItems: "center",
				gap: 12,
			}}
		>
			<Fader
				label={`${source.name}${kindLabel}`}
				db={send?.db ?? null}
				color={color}
				dimmed={muted}
				disabled={disabled}
				onChange={(db) => set({db})}
			/>
			<div
				style={{
					width: "100%",
					height: 76,
					textAlign: "center",
					overflow: "hidden",
				}}
			>
				<div
					style={{
						fontSize: 16,
						fontWeight: 700,
						lineHeight: 1.35,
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
					<div style={{fontSize: 15, color, marginTop: 2}}>
						{strips.length === 0 ? "未割り当て" : "自分"}
					</div>
				)}
			</div>
			<Button
				aria-pressed={muted}
				aria-label={`${source.name}${kindLabel}をミュート`}
				disabled={disabled || send === null}
				onClick={() => set({on: muted})}
				style={{
					width: "100%",
					maxWidth: 120,
					minHeight: 56,
					padding: 4,
					fontSize: 16,
					fontWeight: 700,
					whiteSpace: "nowrap",
					...(muted
						? {
								background: palette.warning,
								borderColor: palette.warning,
								color: palette.background,
							}
						: {}),
				}}
			>
				{muted ? "消音中" : "消音"}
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
		body = (
			<main
				style={{
					flex: 1,
					minHeight: 0,
					display: "flex",
					justifyContent: "safe center",
					gap: 16,
					padding: "16px 20px 20px",
					overflowX: "auto",
				}}
			>
				{GROUPS.map(({kind, label, color}) => {
					const sources = state.sources.filter((s) => s.kind === kind);
					if (sources.length === 0) return null;
					return (
						<section
							key={kind}
							style={{
								// 並んだフェーダーの幅がどのまとまりでも同じになるようにする
								flex: `${sources.length} 1 0`,
								maxWidth: sources.length * 176 + 32,
								display: "flex",
								flexDirection: "column",
								gap: 16,
								padding: 16,
								borderRadius: 14,
								background: palette.panel,
							}}
						>
							<h2 style={{margin: 0, fontSize: 18, color, textAlign: "center"}}>
								{label}
							</h2>
							<div
								style={{
									flex: 1,
									minHeight: 0,
									display: "flex",
									justifyContent: "center",
									gap: 12,
								}}
							>
								{sources.map((source) => (
									<Strip
										// 音の割り当てが変わったら、動かしている途中の操作を引き継がない
										key={`${state.run.pk}-${source.index}-${source.strips.join()}`}
										seat={seat}
										source={source}
										color={color}
										isSelf={source === self}
										send={sendOf(source.strips, mix?.[bus])}
										disabled={!serverConnected || !wingConnected}
									/>
								))}
							</div>
						</section>
					);
				})}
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
					<Ellipsis style={{fontSize: 22, fontWeight: 700}}>
						{self && (
							<>
								<span style={{color: palette[self.kind]}}>
									{roleLabel(self)}
								</span>{" "}
								{self.name}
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
