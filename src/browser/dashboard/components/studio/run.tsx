import {blue, green, pink} from "@mui/material/colors";
import {styled} from "@mui/material/styles";
import {FC, useState} from "react";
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
import {EditRun} from "./edit";
import {RunInfo} from "../schedule/run-info";
import {Typeahead} from "../schedule/typeahead";

const Container = styled(BorderedBox)({
	padding: "16px",
	minHeight: 0,
	overflow: "auto",
	display: "grid",
	gridTemplateRows: "auto auto auto 1fr auto",
	gridGap: "12px",
});

const Selection = styled("div")({
	display: "grid",
	gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)",
	gridGap: "8px",
	alignItems: "start",
});

const EditControls = styled("div")({
	display: "grid",
	gridTemplateColumns: "repeat(2, 1fr)",
	gridGap: "8px",
});

/** スタジオのゲーム画面に出すレイアウトとゲームを選ぶ欄 */
export const StudioRun: FC = () => {
	const studio = useStudioId();
	const run = useStudioRun();
	const layout = useStudioLayout();
	const audio = useStudioAudio();
	const runs = useRuns();
	const edits = useReplicant("run-edits");
	const {currentRun, nextRun} = useProgress();
	const [editing, setEditing] = useState<Run>();

	if (!runs || !edits || layout === null) {
		return null;
	}

	const edited = Boolean(run && edits[run.pk]);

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
				disabled: !target,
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
			<Selection>
				{loadButton("現在のゲームを読み込む", currentRun)}
				{loadButton("次のゲームを読み込む", nextRun)}
			</Selection>
			<Typeahead runs={runs} buttonLabel='読み込む' onSelect={load} />
			{run ? (
				<RunInfo
					run={run}
					label={edited ? "ゲーム画面に表示中・編集済み" : "ゲーム画面に表示中"}
				/>
			) : (
				<div style={{placeSelf: "center"}}>ゲームが選ばれていません</div>
			)}
			<EditControls>
				<ColoredButton
					color={pink}
					ButtonProps={{
						disabled: !run,
						onClick: () => setEditing(run),
					}}
				>
					編集
				</ColoredButton>
				<ColoredButton
					color={green}
					ButtonProps={{disabled: !edited, onClick: discardEdit}}
				>
					再読み込み
				</ColoredButton>
			</EditControls>
			{editing && (
				<EditRun
					defaultValue={editing}
					audio={{
						value: audio,
						onChange: (audio) =>
							nodecg.sendMessage("studio:setAudio", {studio, audio}),
						onApplyPreset: () =>
							nodecg.sendMessage("studio:applyAudioPreset", {studio}),
					}}
					onSave={(run) => nodecg.sendMessage("editRun", run)}
					onFinish={() => setEditing(undefined)}
				/>
			)}
		</Container>
	);
};
