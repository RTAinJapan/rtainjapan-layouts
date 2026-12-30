import {blue, grey, orange} from "@mui/material/colors";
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
import {BorderedBox} from "../lib/bordered-box";
import {ColoredButton} from "../lib/colored-button";
import {RunForm} from "./run-form";
import {Typeahead} from "../schedule/typeahead";

const Container = styled(BorderedBox)({
	padding: "16px",
	minHeight: 0,
	display: "grid",
	gridTemplateRows: "auto auto minmax(0, 1fr)",
	gridGap: "12px",
});

const Selection = styled("div")({
	display: "grid",
	gridTemplateColumns: "auto minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1.4fr)",
	gridGap: "12px",
	alignItems: "center",
});

const Status = styled("div")<{editing: boolean}>(({editing}) => ({
	padding: "4px",
	textAlign: "center",
	borderRadius: "4px",
	background: editing ? orange[100] : grey[100],
}));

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
		<ColoredButton
			color={blue}
			ButtonProps={{
				disabled: locked || !target,
				title: target?.title,
				style: {minWidth: 0},
				onClick: () => target && load(target),
			}}
		>
			<span style={{minWidth: 0}}>
				<div>{label}</div>
				<div
					style={{
						fontSize: 12,
						overflow: "hidden",
						textOverflow: "ellipsis",
					}}
				>
					{target ? `#${target.index} ${target.title}` : "ゲームがありません"}
				</div>
			</span>
		</ColoredButton>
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
				<label>
					レイアウト{" "}
					<select
						value={layout}
						style={{height: 32}}
						onChange={(e) => {
							nodecg.sendMessage("studio:setLayout", {
								studio,
								layout: e.currentTarget.value,
							});
						}}
					>
						{LAYOUTS.map((name) => (
							<option key={name} value={name}>
								{name}
							</option>
						))}
					</select>
				</label>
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
				<>
					<Status editing={editing}>
						{editing
							? "編集中 (保存するまで反映されません)"
							: `ゲーム画面に表示中 (#${run.index})${edited ? "・編集済み" : ""}`}
					</Status>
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
				</>
			) : (
				<div style={{gridRow: "2 / -1", placeSelf: "center"}}>
					ゲームが選ばれていません
				</div>
			)}
		</Container>
	);
};
