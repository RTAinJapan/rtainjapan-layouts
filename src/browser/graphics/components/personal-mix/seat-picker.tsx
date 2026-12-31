// タブレットを置いている席を選ぶ画面。卓を選び、次にその卓のヘッドセットを選ぶ。
// 隣の卓を誤って操作しないよう、卓を選び直すには長押しと確認が要る。

import styled from "@emotion/styled";
import {useEffect, useRef, useState} from "react";
import {
	DECKS,
	busOfSeat,
	seatsOfDeck,
	type Deck,
	type Seat,
} from "../../../../extension/lib/personal-mix";
import type {AudioConfig} from "../../../../nodecg/generated/audio-config";
import {HoldButton} from "./hold-button";
import {personAtSeat, roleLabel, seatLabel, type DeckState} from "./logic";
import {palette} from "./palette";
import {Button, Ellipsis, Header} from "./ui";

// 選ぶのをやめて、今の席の画面に戻る。まだ席を選んでいなければ null
type Back = {seat: Seat; onBack: () => void} | null;

const NO_GAME = "ゲームが割り当てられていません";
const selectedStyle = {background: palette.frame, color: palette.navy};

const Title = styled.div({flex: 1, fontSize: 24, fontWeight: 800});

const BackButton = ({back}: {back: Back}) =>
	back && (
		<Button onClick={back.onBack} style={{flexShrink: 0}}>
			{back.seat.deck}卓 {seatLabel(back.seat)}に戻る
		</Button>
	);

export const DeckPicker = ({
	decks,
	back,
	onSelect,
}: {
	decks: Record<Deck, DeckState | null>;
	back: Back;
	onSelect: (deck: Deck) => void;
}) => (
	<>
		<Header>
			<Title>このタブレットを置いている卓を選んでください</Title>
			<BackButton back={back} />
		</Header>
		<div
			style={{
				flex: 1,
				minHeight: 0,
				display: "grid",
				gridTemplateColumns: "1fr 1fr",
				gap: 20,
				padding: "8px 20px 20px",
			}}
		>
			{DECKS.map((deck) => {
				const state = decks[deck];
				const isSelected = back?.seat.deck === deck;
				const people = (state?.sources ?? []).filter(
					({kind}) => kind === "runner" || kind === "commentator",
				);
				return (
					<Button
						key={deck}
						aria-pressed={isSelected}
						onClick={() => onSelect(deck)}
						style={{
							minWidth: 0,
							display: "grid",
							alignContent: "center",
							gap: 12,
							padding: 24,
							...(isSelected ? selectedStyle : {}),
						}}
					>
						<div style={{fontSize: 96, fontWeight: 800, lineHeight: 1.2}}>
							{deck}卓
						</div>
						<div style={{fontSize: 22, fontWeight: 800, lineHeight: 1.4}}>
							{state?.run.title ?? NO_GAME}
						</div>
						<div style={{fontSize: 18, lineHeight: 1.5}}>
							{people.map(({name}) => name).join("、")}
						</div>
					</Button>
				);
			})}
		</div>
	</>
);

const Dialog = styled.dialog({
	width: "min(520px, calc(100vw - 40px))",
	padding: 28,
	color: palette.text,
	background: palette.navy,
	border: `2px solid ${palette.frame}`,
	borderRadius: 6,
	"&::backdrop": {background: "rgba(0, 0, 0, 0.6)"},
});

const ChangeDeckDialog = ({
	deck,
	onCancel,
	onConfirm,
}: {
	deck: Deck;
	onCancel: () => void;
	onConfirm: () => void;
}) => {
	const ref = useRef<HTMLDialogElement>(null);
	useEffect(() => {
		ref.current?.showModal();
	}, []);
	return (
		<Dialog
			ref={ref}
			aria-labelledby='change-deck-title'
			onClose={onCancel}
			// 長押しのキーリピートで、開いた直後にボタンが押されないようにする
			onKeyDown={(e) => {
				if (e.repeat && e.key === "Enter") e.preventDefault();
			}}
		>
			<h2
				id='change-deck-title'
				style={{margin: 0, fontSize: 24, fontWeight: 800}}
			>
				卓を選び直しますか？
			</h2>
			<p style={{margin: "12px 0 24px", fontSize: 18, lineHeight: 1.6}}>
				{`いまは${deck}卓用です。タブレットを別の卓に置いたときだけ、選び直してください。`}
			</p>
			<div style={{display: "flex", justifyContent: "flex-end", gap: 12}}>
				<Button onClick={onCancel}>キャンセル</Button>
				<Button onClick={onConfirm} style={{background: palette.blue}}>
					選び直す
				</Button>
			</div>
		</Dialog>
	);
};

export const HeadsetPicker = ({
	deck,
	config,
	state,
	back,
	onSelect,
	onChangeDeck,
}: {
	deck: Deck;
	config: AudioConfig;
	state: DeckState | null;
	back: Back;
	onSelect: (seat: Seat) => void;
	onChangeDeck: () => void;
}) => {
	const [confirming, setConfirming] = useState(false);
	return (
		<>
			<Header>
				<div style={{fontSize: 32, fontWeight: 800}}>{deck}卓</div>
				<Title>ヘッドセットを選んでください</Title>
				<BackButton back={back} />
			</Header>
			<div
				style={{
					flex: 1,
					minHeight: 0,
					overflowY: "auto",
					display: "flex",
					flexDirection: "column",
					gap: 12,
					padding: "8px 20px 20px",
				}}
			>
				<Ellipsis style={{flexShrink: 0, color: palette.subtext}}>
					{state?.run.title ?? NO_GAME}
				</Ellipsis>
				{seatsOfDeck(deck, config).map((seat) => {
					const hasBus = busOfSeat(config, seat) !== null;
					const person = personAtSeat(seat, config, state?.sources ?? []);
					const isSelected =
						back?.seat.deck === deck && back.seat.index === seat.index;
					return (
						<Button
							key={seat.index}
							disabled={!hasBus}
							aria-pressed={isSelected}
							onClick={() => onSelect(seat)}
							style={{
								flexShrink: 0,
								display: "flex",
								alignItems: "center",
								gap: 20,
								minHeight: 80,
								padding: "8px 24px",
								textAlign: "left",
								...(isSelected ? selectedStyle : {}),
							}}
						>
							<span style={{fontSize: 24, fontWeight: 800, flexShrink: 0}}>
								{seatLabel(seat)}
							</span>
							<Ellipsis style={{fontSize: 22}}>
								{!hasBus
									? "バスが未設定です"
									: person && `${roleLabel(person)} ${person.name}`}
							</Ellipsis>
						</Button>
					);
				})}
				{/* 席のボタンと押し間違えないよう、離して置く */}
				<div style={{marginTop: "auto", paddingTop: 12, flexShrink: 0}}>
					<HoldButton onHold={() => setConfirming(true)}>
						長押しで卓を選び直す
					</HoldButton>
				</div>
			</div>
			{confirming && (
				<ChangeDeckDialog
					deck={deck}
					onCancel={() => setConfirming(false)}
					onConfirm={onChangeDeck}
				/>
			)}
		</>
	);
};
