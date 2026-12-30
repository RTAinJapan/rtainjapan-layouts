import Button from "@mui/material/Button";
import TextField from "@mui/material/TextField";
import {styled} from "@mui/material/styles";
import {FC} from "react";
import {LAYOUTS} from "../../../../extension/lib/layouts";
import {Run} from "../../../../nodecg/replicants";
import {
	useStudioAudio,
	useStudioId,
	useStudioLayout,
	useStudioRun,
} from "../../../studio";
import {useProgress, useRuns} from "../../../runs";
import {useReplicant} from "../../../use-replicant";
import {RunForm} from "./run-form";
import {Typeahead} from "../schedule/typeahead";

const Container = styled("div")({
	minHeight: 0,
	display: "grid",
	gridTemplateRows: "auto minmax(0, 1fr)",
	gridGap: "24px",
});

const Selection = styled("div")({
	paddingBottom: "16px",
	borderBottom: "1px solid #bdbdbd",
	display: "grid",
	gridTemplateColumns: "160px minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1.2fr)",
	gridGap: "12px",
	alignItems: "center",
});

/** スタジオのゲーム画面に出すレイアウトとゲームを選ぶ欄 */
export const StudioRun: FC<{
	editing: boolean;
	onEditingChange(editing: boolean): void;
}> = ({editing, onEditingChange}) => {
	const studio = useStudioId();
	const run = useStudioRun();
	const layout = useStudioLayout();
	const audio = useStudioAudio();
	const runs = useRuns();
	const edits = useReplicant("run-edits");
	const {currentRun, nextRun} = useProgress();

	if (!runs || !edits || !audio || layout === null) {
		return null;
	}

	const edited = Boolean(run && edits[run.pk]);
	// 編集中の内容を失わないよう、保存かキャンセルをするまで読み込めないようにする
	const locked = editing && Boolean(run);

	const load = (target: Run) => {
		// ゲームの情報は共通なので消えないが、マイク・ゲーム音の割り当ては置き換わる
		if (
			run &&
			!confirm(
				`「${target.title}」を読み込みます。このスタジオのゲーム画面は「${run.title}」から切り替わり、マイク・ゲーム音の割り当てはプリセットで上書きされます。よろしいですか？`,
			)
		) {
			return;
		}
		nodecg.sendMessage("studio:loadRun", {studio, runPk: target.pk});
	};

	const loadButton = (label: string, target: Run | undefined) => (
		<Button
			variant='outlined'
			disabled={locked || !target}
			title={target?.title}
			style={{minWidth: 0}}
			onClick={() => target && load(target)}
		>
			<span style={{minWidth: 0}}>
				<div>{label}</div>
				<div
					style={{
						fontSize: 12,
						whiteSpace: "nowrap",
						overflow: "hidden",
						textOverflow: "ellipsis",
					}}
				>
					{target ? `#${target.index} ${target.title}` : "ゲームがありません"}
				</div>
			</span>
		</Button>
	);

	const discardEdit = () => {
		if (
			run &&
			confirm(
				"このゲームの編集した内容は、待機画面なども含めて破棄されます。ゲームを再読み込みしますか？",
			)
		) {
			nodecg.sendMessage("discardRunEdit", run.pk);
		}
	};

	return (
		<Container>
			<Selection>
				<TextField
					select
					size='small'
					label='レイアウト'
					value={layout}
					slotProps={{select: {native: true}}}
					onChange={(e) => {
						nodecg.sendMessage("studio:setLayout", {
							studio,
							layout: e.target.value,
						});
					}}
				>
					{LAYOUTS.map((name) => (
						<option key={name} value={name}>
							{name}
						</option>
					))}
				</TextField>
				{loadButton("現在のゲームを読み込む", currentRun)}
				{loadButton("次のゲームを読み込む", nextRun)}
				<Typeahead
					runs={runs}
					disabled={locked}
					buttonLabel='読み込む'
					onSelect={load}
				/>
			</Selection>
			{run ? (
				<RunForm
					run={run}
					audio={audio}
					edited={edited}
					editing={editing}
					onEditingChange={onEditingChange}
					onSave={async (changes) => {
						if (changes.run) {
							await nodecg.sendMessage("editRun", changes.run);
						}
						if (changes.audio) {
							await nodecg.sendMessage("studio:setAudio", {
								studio,
								audio: changes.audio,
							});
						}
					}}
					onDiscardEdit={discardEdit}
				/>
			) : (
				<div style={{placeSelf: "center"}}>ゲームが選ばれていません</div>
			)}
		</Container>
	);
};
