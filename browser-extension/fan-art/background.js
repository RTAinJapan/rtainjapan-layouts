// NodeCG と Bluesky API への通信はすべてここで行う。
// コンテンツスクリプト (x.com / bsky.app のページ) から直接 NodeCG へ fetch すると、
// CORS やプライベートネットワークへのアクセス制限に掛かるため。

const API_PATH = "/fan-art";
const BSKY_API = "https://public.api.bsky.app/xrpc";

const getNodecgUrl = async () => {
	const {nodecgUrl} = await chrome.storage.local.get("nodecgUrl");
	return typeof nodecgUrl === "string" && nodecgUrl ? nodecgUrl : null;
};

const readError = async (res) => {
	try {
		const body = await res.json();
		if (body && typeof body.error === "string") {
			return body.error;
		}
	} catch {
		// JSON 以外のレスポンスはステータスだけ伝える
	}
	return `HTTP ${res.status}`;
};

const register = async (fanArt) => {
	const nodecgUrl = await getNodecgUrl();
	if (!nodecgUrl) {
		return {
			ok: false,
			needsSetup: true,
			message: "NodeCG の URL が設定されていません",
		};
	}
	// 許可が無いと、POST は NodeCG に届いて登録されるのにレスポンスが CORS で
	// 読めず「失敗」に見える。二重登録を防ぐため、許可が無ければ送らない。
	const {protocol, hostname} = new URL(nodecgUrl);
	const granted = await chrome.permissions.contains({
		origins: [`${protocol}//${hostname}/*`],
	});
	if (!granted) {
		return {
			ok: false,
			needsSetup: true,
			message: `${nodecgUrl} へのアクセスが許可されていません。設定画面で保存し直してください`,
		};
	}
	let res;
	try {
		res = await fetch(new URL(API_PATH, nodecgUrl), {
			method: "POST",
			headers: {"Content-Type": "application/json"},
			body: JSON.stringify(fanArt),
		});
	} catch (error) {
		return {
			ok: false,
			needsSetup: true,
			message: `NodeCG (${nodecgUrl}) に接続できません: ${error}`,
		};
	}
	if (res.ok) {
		return {ok: true};
	}
	return {ok: false, status: res.status, message: await readError(res)};
};

const bskyGet = async (method, params) => {
	const url = new URL(`${BSKY_API}/${method}`);
	for (const [key, value] of Object.entries(params)) {
		url.searchParams.set(key, value);
	}
	const res = await fetch(url);
	if (!res.ok) {
		throw new Error(`Bluesky API ${method}: ${await readError(res)}`);
	}
	return res.json();
};

const collectBskyImages = (embed) => {
	if (!embed) {
		return [];
	}
	if (embed.$type === "app.bsky.embed.images#view") {
		return embed.images.map((image) => ({
			url: image.fullsize,
			thumb: image.thumb,
		}));
	}
	if (embed.$type === "app.bsky.embed.recordWithMedia#view") {
		return collectBskyImages(embed.media);
	}
	return [];
};

// actor は handle か DID、rkey は投稿 URL の /post/ の後ろ。
const getBskyPost = async ({actor, rkey}) => {
	const did = actor.startsWith("did:")
		? actor
		: (await bskyGet("com.atproto.identity.resolveHandle", {handle: actor}))
				.did;
	const {posts} = await bskyGet("app.bsky.feed.getPosts", {
		uris: `at://${did}/app.bsky.feed.post/${rkey}`,
	});
	const post = posts?.[0];
	if (!post) {
		throw new Error("投稿が見つかりません");
	}
	return {
		name: post.author.displayName || post.author.handle,
		userId: post.author.handle,
		text: post.record?.text ?? "",
		images: collectBskyImages(post.embed),
	};
};

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
	const handle = async () => {
		switch (message?.type) {
			case "register":
				return register(message.fanArt);
			case "bsky:getPost":
				return {ok: true, post: await getBskyPost(message)};
			case "openOptions":
				await chrome.runtime.openOptionsPage();
				return {ok: true};
			default:
				return {ok: false, message: `unknown message: ${message?.type}`};
		}
	};
	handle().then(sendResponse, (error) => {
		sendResponse({ok: false, message: String(error?.message ?? error)});
	});
	// sendResponse を非同期で呼ぶ
	return true;
});

chrome.action.onClicked.addListener(() => {
	chrome.runtime.openOptionsPage();
});
