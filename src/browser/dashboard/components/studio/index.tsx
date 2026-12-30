import {styled} from "@mui/material/styles";
import {FC, useState} from "react";
import {
	StudioProvider,
	studios,
	useStudioRun,
	useStudioTimer,
} from "../../../studio";
import {Checklist} from "../checklist";
import {Timekeeper} from "../timekeeper";
import {StudioRun} from "./run";

const STORAGE_KEY = "rtainjapan-layouts:studio";

const Container = styled("div")({
	minHeight: 0,
	display: "grid",
	gridTemplateRows: "auto minmax(0, 1fr)",
});

const Tabs = styled("div")({
	display: "grid",
	gridAutoFlow: "column",
	gridAutoColumns: "minmax(0, 1fr)",
	gridGap: "8px",
});

const TabButton = styled("button")<{selected: boolean}>(({selected}) => ({
	minWidth: 0,
	padding: "8px 12px",
	border: `2px solid ${selected ? "#1565c0" : "#bdbdbd"}`,
	borderBottom: "none",
	borderRadius: "8px 8px 0 0",
	background: selected ? "#1565c0" : "#f5f5f5",
	color: selected ? "white" : "black",
	fontFamily: "inherit",
	textAlign: "left",
	cursor: "pointer",
}));

const Ellipsis = styled("div")({
	whiteSpace: "nowrap",
	overflow: "hidden",
	textOverflow: "ellipsis",
});

const Body = styled("div")({
	minHeight: 0,
	border: "2px solid #1565c0",
	padding: "12px",
	display: "grid",
	gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
	gridTemplateRows: "minmax(0, 1fr)",
	gridGap: "12px",
});

const TimerColumn = styled("div")({
	minHeight: 0,
	overflow: "auto",
	display: "grid",
	gridTemplateRows: "1fr auto",
	gridGap: "12px",
});

const timerStateLabel = {
	Running: "計測中",
	Stopped: "停止中",
	Finished: "完走",
};

// 選んでいないスタジオの様子も分かるよう、タブにゲーム名とタイムを出す
const TabContent: FC<{name: string}> = ({name}) => {
	const run = useStudioRun();
	const timer = useStudioTimer();
	return (
		<>
			<div style={{display: "flex", justifyContent: "space-between"}}>
				<b>{name}</b>
				{timer && (
					<span>
						{timerStateLabel[timer.timerState]} {timer.formatted}
					</span>
				)}
			</div>
			<Ellipsis style={{fontSize: 13}}>
				{run ? run.title : "ゲームが選ばれていません"}
			</Ellipsis>
		</>
	);
};

/** スタジオを選んで、そのゲーム画面とタイマーを操作する欄 */
export const Studio: FC = () => {
	const [selectedId, setSelectedId] = useState(() =>
		localStorage.getItem(STORAGE_KEY),
	);
	const selected = studios.find(({id}) => id === selectedId) ?? studios[0];

	if (!selected) {
		return null;
	}

	return (
		<Container>
			<Tabs role='tablist'>
				{studios.map(({id, name}) => (
					<StudioProvider key={id} value={id}>
						<TabButton
							type='button'
							role='tab'
							aria-selected={id === selected.id}
							selected={id === selected.id}
							onClick={() => {
								localStorage.setItem(STORAGE_KEY, id);
								setSelectedId(id);
							}}
						>
							<TabContent name={name} />
						</TabButton>
					</StudioProvider>
				))}
			</Tabs>
			{/* 編集中の内容を別のスタジオに持ち込まないよう、切り替えるたびに作り直す */}
			<StudioProvider key={selected.id} value={selected.id}>
				<Body>
					<TimerColumn>
						<Timekeeper />
						<Checklist />
					</TimerColumn>
					<StudioRun />
				</Body>
			</StudioProvider>
		</Container>
	);
};
