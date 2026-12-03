import {CSSProperties, useEffect, useRef} from "react";
import {Application, Assets, Graphics, Sprite} from "pixi.js";

export const makeRoundedRect = (
	xInset: number,
	yInset: number,
	wInset: number,
	hInset: number,
	radius: number,
	borderWidth?: number,
) => ({
	x: xInset - (borderWidth || 0),
	y: yInset - (borderWidth || 0),
	width: wInset + (borderWidth || 0) * 2,
	height: hInset + (borderWidth || 0) * 2,
	radius,
});

export const RoundedHoleImage: React.FunctionComponent<{
	src: string;
	width: number;
	height: number;
	roundedRect: {
		x: number;
		y: number;
		width: number;
		height: number;
		radius: number;
		border?: {
			color: string;
			width: number;
		};
	};
	style?: CSSProperties;
}> = ({src, roundedRect, width, height, style}) => {
	const containerRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		const container = containerRef.current;
		if (!container) {
			return;
		}

		// pixi.js v8 の Application は非同期で初期化される。初期化中に
		// アンマウントや再描画が起きた場合に備えて、破棄済みかどうかを追跡する。
		let disposed = false;
		let initialized = false;
		const app = new Application();

		const setup = async () => {
			// v6 と同様にくり抜いた部分が透過するよう、背景は透明にする。
			await app.init({width, height, backgroundAlpha: 0});
			initialized = true;
			if (disposed) {
				app.destroy({removeView: true});
				return;
			}
			container.appendChild(app.canvas);

			const texture = await Assets.load(src);
			if (disposed) {
				return;
			}
			const image = new Sprite(texture);

			// 角丸矩形の部分を背景画像からくり抜く (v6 の BLEND_MODES.DST_OUT 相当)
			const cameraArea = new Graphics()
				.roundRect(
					roundedRect.x,
					roundedRect.y,
					roundedRect.width,
					roundedRect.height,
					roundedRect.radius,
				)
				.fill(0x000000);
			cameraArea.blendMode = "erase";

			app.stage.addChild(image, cameraArea);
		};
		void setup();

		return () => {
			disposed = true;
			if (initialized) {
				app.destroy({removeView: true});
			}
		};
	}, [
		height,
		width,
		src,
		roundedRect.x,
		roundedRect.y,
		roundedRect.width,
		roundedRect.height,
		roundedRect.radius,
	]);

	return (
		<div>
			<div ref={containerRef} style={style}></div>
			{roundedRect.border && (
				<div
					style={{
						position: "absolute",
						left: `${roundedRect.x}px`,
						top: `${roundedRect.y}px`,
						width: `${roundedRect.width}px`,
						height: `${roundedRect.height}px`,
						borderRadius: `${roundedRect.radius}px`,
						border: `${roundedRect.border.width}px solid ${roundedRect.border.color}`,
					}}
				></div>
			)}
		</div>
	);
};
