import FormControlLabel from "@mui/material/FormControlLabel";
import {FC} from "react";
import {styled} from "@mui/material/styles";
import {useProgress} from "../../../runs";
import {useReplicant} from "../../../use-replicant";
import {BorderedBox} from "../lib/bordered-box";
import {Checkbox} from "./Checkbox";

const Container = styled(BorderedBox)({
	padding: "16px",
	display: "grid",
	gridTemplateColumns: "repeat(2, 1fr)",
	gridTemplateRows: "1fr",
	gridGap: "8px",
	userSelect: "none",
});

const CurrentRunNameRow = styled("div")({
	textAlign: "center",
	gridColumn: "1 / 3",
});

export const Checklist: FC = () => {
	const {currentRun, nextRun} = useProgress();
	const checklistProgress = useReplicant("checklist-progress");
	const checklist = useReplicant("checklist");
	const timer = useReplicant("timer");

	if (!currentRun || !checklist || !checklistProgress || !timer) {
		return null;
	}

	const setupNext =
		timer.timerState === "Running" || timer.timerState === "Finished";
	const targetRun = setupNext && nextRun ? nextRun : currentRun;
	const completed = checklistProgress[targetRun.pk] ?? [];

	return (
		<Container>
			<CurrentRunNameRow>
				{setupNext ? "次のゲーム" : "現在のゲーム"} - {targetRun?.title}
			</CurrentRunNameRow>
			{checklist?.map((checklist) => {
				const complete = completed.includes(checklist.pk);

				return (
					targetRun && (
						<FormControlLabel
							key={checklist.name}
							control={
								<Checkbox
									runPk={targetRun.pk}
									checklist={checklist}
									complete={complete}
								/>
							}
							label={checklist.name}
							style={{
								margin: "0",
								borderRadius: "3px",
								border: "1px solid black",
							}}
						/>
					)
				);
			})}
		</Container>
	);
};
