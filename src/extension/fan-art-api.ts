import express from "express";
import type {NodeCG} from "./nodecg";
import type {TweetsTemp} from "../nodecg/generated/tweets-temp";

type FanArt = TweetsTemp[number];

// API で受け取る service の値から、tweets-temp に入れる値への対応。
// tweets-temp の値はダッシュボードの登録フォームの選択肢と同じで、表示にも
// 使われているため、API の値とは分けて入口で変換する。
// other は X / Bluesky 以外のサービスの投稿を受け入れるための枠。
const SERVICES: Record<string, string> = {
	x: "X(twitter)",
	bluesky: "Bluesky",
	other: "その他",
};

type ParseResult = {ok: true; value: FanArt} | {ok: false; error: string};

const isNonEmptyString = (value: unknown): value is string =>
	typeof value === "string" && value.trim() !== "";

const isHttpUrl = (value: string) => {
	try {
		const url = new URL(value);
		return url.protocol === "http:" || url.protocol === "https:";
	} catch {
		return false;
	}
};

const parseFanArt = (body: unknown): ParseResult => {
	if (typeof body !== "object" || body === null) {
		return {ok: false, error: "JSON のオブジェクトを送ってください"};
	}
	const {text, name, userId, image, service, queued} = body as Record<
		string,
		unknown
	>;
	if (!isNonEmptyString(name)) {
		return {ok: false, error: "name (ユーザー名) がありません"};
	}
	if (!isNonEmptyString(userId)) {
		return {ok: false, error: "userId (ユーザーID) がありません"};
	}
	const internalService =
		typeof service === "string" && Object.hasOwn(SERVICES, service)
			? SERVICES[service]
			: undefined;
	if (!internalService) {
		return {
			ok: false,
			error: `service は ${Object.keys(SERVICES).join(" / ")} のどれかにしてください`,
		};
	}
	if (image !== undefined && image !== "" && typeof image !== "string") {
		return {ok: false, error: "image (画像URL) は文字列にしてください"};
	}
	const imageUrl = typeof image === "string" ? image.trim() : "";
	if (imageUrl && !isHttpUrl(imageUrl)) {
		return {
			ok: false,
			error: "image (画像URL) が http(s) の URL ではありません",
		};
	}
	if (text !== undefined && typeof text !== "string") {
		return {ok: false, error: "text (本文) は文字列にしてください"};
	}
	const bodyText = typeof text === "string" ? text.trim() : "";
	// 画像だけの投稿もあるので、画像があれば本文は空でもよい。
	if (!bodyText && !imageUrl) {
		return {ok: false, error: "本文と画像URLのどちらかは必要です"};
	}
	if (queued !== undefined && typeof queued !== "boolean") {
		return {ok: false, error: "queued は true / false にしてください"};
	}

	const value: FanArt = {
		text: bodyText,
		name: name.trim(),
		userId: userId.trim().replace(/^@/, ""),
		service: internalService,
		queued: queued ?? false,
	};
	if (imageUrl) {
		value.image = imageUrl;
	}
	return {ok: true, value};
};

/**
 * ブラウザ拡張機能 (RTAinJapan/fanart-extension) などから、ファンアート・ツイートを
 * 登録するための API。ダッシュボードの「ツイート」パネルの登録フォームと同じく
 * `tweets-temp` に追加し、画像URLの重複を `tweets-temp-images` で弾く。
 */
export const fanArtApi = (nodecg: NodeCG) => {
	const basePath = "/fan-art";
	const log = new nodecg.Logger("fan-art-api");

	const tweetsTempRep = nodecg.Replicant("tweets-temp");
	const tweetsTempImagesRep = nodecg.Replicant("tweets-temp-images");

	const router = express();

	// 登録済みの画像URLの一覧。拡張機能が投稿ごとに登録済みかどうかを表示するのと、
	// 設定画面の接続テストに使う。表示や削除で tweets-temp から消えたものも含む
	// (重複チェックと同じ範囲)。
	router.get("/", (_req, res) => {
		res.json({ok: true, images: tweetsTempImagesRep.value ?? []});
	});

	router.post("/", (req, res) => {
		const result = parseFanArt(req.body);
		if (!result.ok) {
			res.status(400).json({ok: false, error: result.error});
			return;
		}
		const fanArt = result.value;

		const images = tweetsTempImagesRep.value ?? [];
		if (fanArt.image && images.includes(fanArt.image)) {
			res.status(409).json({ok: false, error: "該当の画像URLは登録済です"});
			return;
		}

		tweetsTempRep.value = [...(tweetsTempRep.value ?? []), fanArt];
		if (fanArt.image) {
			tweetsTempImagesRep.value = [...images, fanArt.image];
		}
		log.info(
			`Registered: ${fanArt.name} (@${fanArt.userId}) - ${fanArt.service}${
				fanArt.image ? ` ${fanArt.image}` : ""
			}`,
		);
		res.status(201).json({ok: true});
	});

	nodecg.mount(basePath, router);
	log.info(
		`Mounted fan-art API to: ${new URL(
			basePath,
			`${nodecg.config.ssl ? "https" : "http"}://${nodecg.config.baseURL}`,
		)}`,
	);
};
