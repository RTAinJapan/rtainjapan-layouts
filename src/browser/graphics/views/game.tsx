// スタジオのゲーム画面。URL の studio でスタジオを指定する (game.html?studio=A)。
// レイアウトはスタジオの replicant で決まり、ダッシュボードから変えるとその場で切り替わる。

import "modern-normalize/modern-normalize.css";
import "../styles/google-fonts.css";

import {type ComponentType, useEffect, useState} from "react";
import {render} from "../../render.js";
import {StudioProvider, studios, useStudioLayout} from "../../studio.js";
import {SyncDisplayProvider} from "../components/nameplate/sync-display.js";

const Game = () => {
	const layout = useStudioLayout();
	const [Scene, setScene] = useState<ComponentType | null>(null);

	useEffect(() => {
		if (!layout) {
			return;
		}
		// 次のレイアウトを読み込み終わるまでは、今の表示を残す
		let cancelled = false;
		(async () => {
			try {
				const {default: scene} = await import(`./game-scene/${layout}.tsx`);
				if (!cancelled) {
					setScene(() => scene);
				}
			} catch (error) {
				nodecg.log.error(`Failed to load layout: ${layout}`, error);
			}
		})();
		return () => {
			cancelled = true;
		};
	}, [layout]);

	return Scene && <Scene />;
};

// 別のスタジオを出してしまわないよう、指定がない・間違っているときは使える URL を出す
const UnknownStudio = ({id}: {id: string | null}) => (
	<div style={{padding: "40px", fontSize: "32px", background: "white"}}>
		<p>
			{id === null
				? "スタジオが指定されていません。"
				: `スタジオ「${id}」は設定にありません。`}
			次のどれかを開いてください。
		</p>
		<ul>
			{studios.map((studio) => (
				<li key={studio.id}>
					<a href={`?studio=${studio.id}`}>
						game.html?studio={studio.id} ({studio.name})
					</a>
				</li>
			))}
		</ul>
	</div>
);

const studioId = new URLSearchParams(location.search).get("studio");

render(
	studioId !== null && studios.some(({id}) => id === studioId) ? (
		<StudioProvider value={studioId}>
			<SyncDisplayProvider>
				<Game />
			</SyncDisplayProvider>
		</StudioProvider>
	) : (
		<UnknownStudio id={studioId} />
	),
);
