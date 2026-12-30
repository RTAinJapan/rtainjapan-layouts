import FormControlLabel from "@mui/material/FormControlLabel";
import {FC} from "react";
import {styled} from "@mui/material/styles";
import {useStudioRun} from "../../../studio";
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

const RunNameRow = styled("div")({
	textAlign: "center",
	gridColumn: "1 / 3",
});

export const Checklist: FC = () => {
	const run = useStudioRun();
	const checklist = useReplicant("checklist");

	if (!run || !checklist) {
		return null;
	}

	return (
		<Container>
			<RunNameRow>{run.title}</RunNameRow>
			{checklist.map((item) => (
				<FormControlLabel
					key={item.name}
					control={
						<Checkbox
							runPk={run.pk}
							checklist={item}
							complete={run.completedChecklist.includes(item.pk)}
						/>
					}
					label={item.name}
					style={{
						margin: "0",
						borderRadius: "3px",
						border: "1px solid black",
					}}
				/>
			))}
		</Container>
	);
};
