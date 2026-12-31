import {styled} from "@mui/material/styles";
import {FC, useState} from "react";
import {StudioProvider, studios, useStudioRun} from "../../../studio";
import {StudioRun} from "./run";

// ページを単独で開いて `?studio=<id>` を付けると、そのスタジオ専用のページになる。
// 開いている間に URL は変わらないので、最初に一度だけ読む。
// NodeCG のダッシュボードの中では (外側の URL のクエリは NodeCG に消されるので) 指定できない。
const requestedId = new URLSearchParams(location.search).get("studio");
const requestedStudio = studios.find(({id}) => id === requestedId);

const Container = styled("div")({
	minHeight: 0,
	display: "grid",
	gridTemplateRows: "auto minmax(0, 1fr)",
	gridGap: "16px",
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
	borderRadius: "8px",
	background: selected ? "#1565c0" : "#f5f5f5",
	color: selected ? "white" : "black",
	fontFamily: "inherit",
	textAlign: "left",
	cursor: "pointer",
}));

const Heading = styled("h1")({
	margin: 0,
	fontSize: "24px",
});

const RunTitle = styled("div")({
	fontSize: "13px",
	whiteSpace: "nowrap",
	overflow: "hidden",
	textOverflow: "ellipsis",
});

const Guide = styled("div")({
	placeSelf: "center",
	fontSize: "24px",
});

const TabContent: FC<{name: string}> = ({name}) => {
	const run = useStudioRun();
	return (
		<>
			<b>{name}</b>
			<RunTitle>{run ? run.title : "ゲームが選ばれていません"}</RunTitle>
		</>
	);
};

/** スタジオを選んで、そのゲーム画面を操作する欄 */
export const Studio: FC = () => {
	const [selectedId, setSelectedId] = useState(requestedStudio?.id);
	const [editing, setEditing] = useState(false);
	// 別のスタジオを誤って操作しないよう、指定がなければ選ぶまで何も出さない
	const selected = studios.find(({id}) => id === selectedId);

	return (
		<Container>
			{requestedStudio ? (
				<Heading>{requestedStudio.name}</Heading>
			) : (
				<Tabs role='tablist'>
					{studios.map(({id, name}) => (
						<StudioProvider key={id} value={id}>
							<TabButton
								type='button'
								role='tab'
								aria-selected={id === selected?.id}
								selected={id === selected?.id}
								onClick={() => {
									if (id === selected?.id) {
										return;
									}
									if (
										editing &&
										!confirm(
											"編集中の内容は保存されていません。破棄してスタジオを切り替えますか？",
										)
									) {
										return;
									}
									setEditing(false);
									setSelectedId(id);
								}}
							>
								<TabContent name={name} />
							</TabButton>
						</StudioProvider>
					))}
				</Tabs>
			)}
			{selected ? (
				// 編集中の内容を別のスタジオに持ち込まないよう、切り替えるたびに作り直す
				<StudioProvider key={selected.id} value={selected.id}>
					<StudioRun editing={editing} onEditingChange={setEditing} />
				</StudioProvider>
			) : (
				<Guide>スタジオを選んでください</Guide>
			)}
		</Container>
	);
};
