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
	useStudioTimer,
} from "../../../studio";
import {useReplicant} from "../../../use-replicant";
import {BorderedBox} from "../lib/bordered-box";
import {ColoredButton} from "../lib/colored-button";
import {EditRun} from "../schedule/edit";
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
	const timer = useStudioTimer();
	const layout = useStudioLayout();
	const audio = useStudioAudio();
	const schedule = useReplicant("schedule");
	const currentRun = useReplicant("current-run");
	const nextRun = useReplicant("next-run");
	const [editing, setEditing] = useState<Run>();

	if (!timer || !schedule || layout === null) {
		return null;
	}

	const running = timer.timerState === "Running";

	const load = (source: "current" | "next" | number, title: string) => {
		// 読み込むと、このスタジオで編集した内容とマイク・ゲーム音の割り当てが置き換わる
		if (
			run &&
			!confirm(
				`「${title}」を読み込みます。このスタジオのゲーム「${run.title}」の情報は、編集した内容やマイク・ゲーム音の割り当ても含めて上書きされます。よろしいですか？`,
			)
		) {
			return;
		}
		nodecg.sendMessage("studio:loadRun", {studio, source});
	};

	const loadButton = (
		source: "current" | "next",
		label: string,
		target: Run | null | undefined,
	) => (
		<ColoredButton
			color={blue}
			ButtonProps={{
				disabled: running || !target,
				title: target?.title,
				style: {minWidth: 0},
				onClick: () => target && load(source, target.title),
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

	const refresh = () => {
		if (confirm("編集した内容は破棄されます。ゲームを再読み込みしますか？")) {
			nodecg.sendMessage("studio:refreshRun", {studio});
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
				{loadButton("current", "現在のゲームを読み込む", currentRun)}
				{loadButton("next", "次のゲームを読み込む", nextRun)}
			</Selection>
			<Typeahead
				runs={schedule}
				disabled={running}
				buttonLabel='読み込む'
				onSelect={({pk, title}) => load(pk, title)}
			/>
			{run ? (
				<RunInfo run={run} label='ゲーム画面に表示中' />
			) : (
				<div style={{placeSelf: "center"}}>ゲームが選ばれていません</div>
			)}
			<EditControls>
				<ColoredButton
					color={pink}
					ButtonProps={{
						disabled: !run,
						onClick: () => setEditing(run ?? undefined),
					}}
				>
					編集
				</ColoredButton>
				<ColoredButton
					color={green}
					ButtonProps={{disabled: !run, onClick: refresh}}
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
					onSave={(run) =>
						nodecg.sendMessage("studio:modifyRun", {studio, run})
					}
					onFinish={() => setEditing(undefined)}
				/>
			)}
		</Container>
	);
};
