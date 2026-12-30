import {grey, green, pink, purple} from "@mui/material/colors";
import ArrowBack from "@mui/icons-material/ArrowBack";
import ArrowForward from "@mui/icons-material/ArrowForward";
import {styled} from "@mui/material/styles";
import {FC, useState} from "react";
import {Run} from "../../../../nodecg/replicants";
import {useReplicant} from "../../../use-replicant";
import {BorderedBox} from "../lib/bordered-box";
import {ColoredButton} from "../lib/colored-button";
import {EditRun} from "./edit";
import {Typeahead} from "./typeahead";

// 待機画面 (break.html / setup-counter.html) に出すゲームを進める欄。
// ゲーム画面に出すゲームはスタジオごとに選ぶ (components/studio)。

const Container = styled(BorderedBox)({
	padding: "16px",
	display: "grid",
	gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)",
	gridGap: "12px 16px",
	alignItems: "start",
});

const Title = styled("div")({
	gridColumn: "1 / -1",
	fontWeight: "bold",
});

const SelectionContainer = styled("div")({
	gridColumn: "1 / -1",
	display: "grid",
	gridTemplateColumns: "1fr 50% 1fr",
	gridGap: "8px",
});

const Row = styled("div")({
	minWidth: 0,
	display: "grid",
	gridGap: "4px",
});

const Ellipsis = styled("div")({
	whiteSpace: "nowrap",
	overflow: "hidden",
	textOverflow: "ellipsis",
});

const Buttons = styled("div")({
	display: "grid",
	gridTemplateColumns: "repeat(2, 1fr)",
	gridGap: "8px",
});

// 閉幕表示中は、最終ゲームの情報の代わりに出す
const EndingDisplay = styled("div")({
	gridColumn: "1 / -1",
	textAlign: "center",
	color: grey[600],
});

type Deck = "current" | "next";

const refreshRun = (deck: Deck) => {
	if (confirm("編集した内容は破棄されます。ゲームを再読み込みしますか？")) {
		nodecg.sendMessage("refreshRun", deck);
	}
};

const RunRow: FC<{label: string; run: Run; deck: Deck; onEdit(): void}> = ({
	label,
	run,
	deck,
	onEdit,
}) => (
	<Row>
		<Ellipsis style={{fontSize: 12, color: grey[700]}}>
			{label} (#{run.index})
		</Ellipsis>
		<Ellipsis title={run.title}>{run.title}</Ellipsis>
		<Ellipsis style={{fontSize: 13}}>
			{run.category} - {run.runners.map((r) => r.name).join(", ")}
		</Ellipsis>
		<Buttons>
			<ColoredButton
				color={pink}
				ButtonProps={{size: "small", onClick: onEdit}}
			>
				編集
			</ColoredButton>
			<ColoredButton
				color={green}
				ButtonProps={{size: "small", onClick: () => refreshRun(deck)}}
			>
				再読み込み
			</ColoredButton>
		</Buttons>
	</Row>
);

export const Schedule: FC = () => {
	const currentRun = useReplicant("current-run");
	const nextRun = useReplicant("next-run");
	const schedule = useReplicant("schedule");
	const ending = useReplicant("ending");
	const [editing, setEditing] = useState<Run>();

	if (!schedule) {
		return null;
	}

	return (
		<Container>
			<Title>待機画面</Title>
			<SelectionContainer>
				<ColoredButton
					color={purple}
					ButtonProps={{onClick: () => nodecg.sendMessage("previousRun")}}
				>
					<ArrowBack />前
				</ColoredButton>
				<Typeahead
					runs={schedule}
					buttonLabel='スキップ'
					onSelect={(run) =>
						nodecg.sendMessage("setCurrentRunByIndex", run.index)
					}
				/>
				<ColoredButton
					color={purple}
					ButtonProps={{
						onClick: () => nodecg.sendMessage("nextRun"),
						// 閉幕表示中は最後のゲームより先が無いので「次」を無効化する。
						disabled: Boolean(ending),
					}}
				>
					次<ArrowForward />
				</ColoredButton>
			</SelectionContainer>
			{ending ? (
				<EndingDisplay>全ゲーム完了 (「前」で最終ゲームに戻る)</EndingDisplay>
			) : (
				<>
					{currentRun && (
						<RunRow
							label='現在のゲーム'
							run={currentRun}
							deck='current'
							onEdit={() => setEditing(currentRun)}
						/>
					)}
					{nextRun && (
						<RunRow
							label='次のゲーム'
							run={nextRun}
							deck='next'
							onEdit={() => setEditing(nextRun)}
						/>
					)}
				</>
			)}
			{editing && (
				<EditRun
					defaultValue={editing}
					onSave={(run) => nodecg.sendMessage("modifyRun", run)}
					onFinish={() => setEditing(undefined)}
				/>
			)}
		</Container>
	);
};
