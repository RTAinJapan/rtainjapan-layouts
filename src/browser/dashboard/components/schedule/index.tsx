import {purple, grey} from "@mui/material/colors";
import ArrowBack from "@mui/icons-material/ArrowBack";
import ArrowForward from "@mui/icons-material/ArrowForward";
import {styled} from "@mui/material/styles";
import {FC} from "react";
import {useProgress, useRuns} from "../../../runs";
import {useReplicant} from "../../../use-replicant";
import {BorderedBox} from "../lib/bordered-box";
import {ColoredButton} from "../lib/colored-button";
import {RunInfo} from "./run-info";
import {Typeahead} from "./typeahead";

const Container = styled(BorderedBox)({
	height: "calc(100vh - 32px)",
	padding: "16px",
	display: "grid",
	gridTemplateRows: "auto 1fr",
	gridGap: "12px",
});

const SelectionContainer = styled("div")({
	display: "grid",
	gridTemplateColumns: "1fr 50% 1fr",
	gridGap: "8px",
});

const RunInfoContainer = styled("div")({
	display: "grid",
	gridTemplateColumns: "1fr 0px 1fr",
	gridGap: "16px",
});

const Divider = styled("div")({
	borderLeft: "1px dashed black",
});

// 閉幕表示中は右パネル全体を閉幕用表示に切り替える (最終ゲームの情報は出さない)。
const EndingDisplay = styled("div")({
	display: "grid",
	placeContent: "center",
	justifyItems: "center",
	gap: "16px",
	textAlign: "center",
});

// タイトルは左 (タイマー欄の「全ゲーム完了」) とフォントサイズを合わせる。
const EndingTitle = styled("div")({
	fontSize: "40px",
	fontWeight: "bold",
});

// 補足は少し小さめのキャプション表示。
const EndingHint = styled("div")({
	fontSize: "14px",
	color: grey[600],
});

const moveNextRun = () => {
	nodecg.sendMessage("nextRun");
};

const movePreviousRun = () => {
	nodecg.sendMessage("previousRun");
};

export const Schedule: FC = () => {
	const {currentRun, nextRun, ending} = useProgress();
	const schedule = useRuns();
	const timer = useReplicant("timer");

	if (!timer || !schedule) {
		return null;
	}

	const disablePrevNextButtons = timer.timerState === "Running";

	return (
		<Container>
			<SelectionContainer>
				<ColoredButton
					color={purple}
					ButtonProps={{
						onClick: movePreviousRun,
						disabled: disablePrevNextButtons,
					}}
				>
					<ArrowBack />前
				</ColoredButton>
				<Typeahead
					disabled={disablePrevNextButtons}
					runs={schedule}
					buttonLabel='スキップ'
					onSelect={({pk}) => nodecg.sendMessage("setCurrentRun", pk)}
				/>
				<ColoredButton
					color={purple}
					ButtonProps={{
						onClick: moveNextRun,
						// 閉幕表示中は最後のゲームより先が無いので「次」を無効化する。
						disabled: disablePrevNextButtons || ending,
					}}
				>
					次<ArrowForward />
				</ColoredButton>
			</SelectionContainer>
			{ending ? (
				<EndingDisplay>
					<EndingTitle>全ゲーム完了</EndingTitle>
					<EndingHint>「前」で最終ゲームに戻る</EndingHint>
				</EndingDisplay>
			) : (
				<RunInfoContainer>
					{currentRun && <RunInfo run={currentRun} label='現在のゲーム' />}
					<Divider />
					{nextRun && <RunInfo run={nextRun} label='次のゲーム' />}
				</RunInfoContainer>
			)}
		</Container>
	);
};
