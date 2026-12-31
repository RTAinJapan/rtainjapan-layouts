// スタジオのゲーム画面。URL でスタジオとレイアウトを指定する
// (game.html?studio=A&layout=4x3-1)。映像の合成は OBS のシーンごとに作るので、
// レイアウトもシーンに置いたブラウザソースの URL で決める。

import "modern-normalize/modern-normalize.css";
import "../styles/google-fonts.css";

import type {ComponentType} from "react";
import {render} from "../../render.js";
import {StudioProvider, studios} from "../../studio.js";
import {SyncDisplayProvider} from "../components/nameplate/sync-display.js";

// レイアウト名 (game-scene/ のファイル名) → 読み込む関数
const layouts = new Map(
	Object.entries(
		import.meta.glob<{default: ComponentType}>([
			"./game-scene/*.tsx",
			"!./game-scene/background.tsx",
		]),
	).map(([file, load]) => [file.replace(/^.*\/|\.tsx$/g, ""), load]),
);

// 別のスタジオやレイアウトを出してしまわないよう、指定がない・間違っているときは
// 使える URL を出す
const Guide = ({
	studio,
	layout,
}: {
	studio: string | null;
	layout: string | null;
}) => (
	<div style={{padding: "40px", fontSize: "24px", background: "white"}}>
		<p>
			スタジオ ({studio ?? "指定なし"}) かレイアウト ({layout ?? "指定なし"})
			の指定が正しくありません。次のどれかを開いてください。
		</p>
		{studios.map(({id, name}) => (
			<div key={id}>
				<h2 style={{fontSize: "24px"}}>{name}</h2>
				<div style={{display: "flex", flexWrap: "wrap", gap: "8px 24px"}}>
					{[...layouts.keys()].map((name) => (
						<a key={name} href={`?studio=${id}&layout=${name}`}>
							{name}
						</a>
					))}
				</div>
			</div>
		))}
	</div>
);

const params = new URLSearchParams(location.search);
const studio = params.get("studio");
const layout = params.get("layout");
const load = layout === null ? undefined : layouts.get(layout);

if (studio !== null && studios.some(({id}) => id === studio) && load) {
	load().then(({default: Scene}) => {
		render(
			<StudioProvider value={studio}>
				<SyncDisplayProvider>
					<Scene />
				</SyncDisplayProvider>
			</StudioProvider>,
		);
	});
} else {
	render(<Guide studio={studio} layout={layout} />);
}
