import Button from "@mui/material/Button";
import TextField from "@mui/material/TextField";
import ChevronRight from "@mui/icons-material/ChevronRight";
import Autocomplete from "@mui/material/Autocomplete";
import {styled} from "@mui/material/styles";
import {FC, useState} from "react";
import {Run} from "../../../../nodecg/replicants";

const TypeaheadContainer = styled("div")({
	display: "grid",
	gridTemplateColumns: "minmax(0, 1fr) auto",
	gridGap: "8px",
	alignItems: "center",
});

interface Props {
	runs: Run[];
	disabled?: boolean;
	buttonLabel: string;
	onSelect(run: Run): void;
}

export const Typeahead: FC<Props> = (props: Props) => {
	const [selectedRun, setSelectedRun] = useState<{pk: number}>();

	return (
		<TypeaheadContainer>
			<Autocomplete
				size='small'
				options={props.runs.map((run) => ({
					pk: run.pk,
					label: run.title,
				}))}
				isOptionEqualToValue={(option, value) => {
					return option.pk === value.pk;
				}}
				renderInput={(params) => <TextField {...params} label='ゲーム名' />}
				onChange={(_, value) => {
					setSelectedRun(value ?? undefined);
				}}
			/>
			<Button
				style={{whiteSpace: "nowrap"}}
				onClick={() => {
					const run = props.runs.find((run) => run.pk === selectedRun?.pk);
					if (run) {
						props.onSelect(run);
					}
				}}
				disabled={props.disabled || !selectedRun}
			>
				{props.buttonLabel}
				<ChevronRight />
			</Button>
		</TypeaheadContainer>
	);
};
