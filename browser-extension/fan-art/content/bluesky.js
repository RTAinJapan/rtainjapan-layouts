// Bluesky (bsky.app) の各投稿のアクション欄に登録ボタンを付ける。
// DOM からは投稿の URL (handle と rkey) だけを読み、表示名・本文・画像は
// 公開 API (public.api.bsky.app) からバックグラウンド経由で取る。

(() => {
	const {send, observe, hasButton, createButton, markRegistered, openDialog} =
		globalThis.rtaFanArt;

	const POST_PATH = /^\/profile\/([^/]+)\/post\/([^/?#]+)/;
	const CONTAINER_SELECTOR =
		'[data-testid^="feedItem-by-"], [data-testid^="postThreadItem-by-"]';

	// 投稿の要素から {actor, rkey} を探す。actor は handle か DID。
	const findPostRef = (container) => {
		const testId = container.getAttribute("data-testid");
		const handle = testId.slice(testId.indexOf("-by-") + "-by-".length);
		for (const link of container.querySelectorAll('a[href*="/post/"]')) {
			const match = POST_PATH.exec(link.getAttribute("href"));
			if (match && decodeURIComponent(match[1]) === handle) {
				return {actor: handle, rkey: match[2]};
			}
		}
		// スレッド表示の親投稿には自分へのリンクが無いので、ページの URL を使う。
		const match = POST_PATH.exec(location.pathname);
		if (match && testId.startsWith("postThreadItem-by-")) {
			return {actor: decodeURIComponent(match[1]), rkey: match[2]};
		}
		return null;
	};

	const load = async (container) => {
		const ref = findPostRef(container);
		if (!ref) {
			throw new Error("投稿の URL が見つかりません");
		}
		const result = await send({type: "bsky:getPost", ...ref});
		if (!result?.ok) {
			throw new Error(result?.message ?? "不明なエラー");
		}
		return {service: "Bluesky", ...result.post};
	};

	// いいねボタンから親をたどって、返信ボタンも含む要素 (アクション欄) を探す。
	const findActionRow = (likeButton, container) => {
		let element = likeButton.parentElement;
		while (element && element !== container) {
			if (element.querySelector('[data-testid="replyBtn"]')) {
				return element;
			}
			element = element.parentElement;
		}
		return null;
	};

	const attach = () => {
		for (const likeButton of document.querySelectorAll(
			'[data-testid="likeBtn"]',
		)) {
			const container = likeButton.closest(CONTAINER_SELECTOR);
			if (!container) {
				continue;
			}
			const row = findActionRow(likeButton, container);
			if (!row || hasButton(row)) {
				continue;
			}
			row.append(
				createButton((button) => {
					openDialog(
						() => load(container),
						() => markRegistered(button),
					);
				}),
			);
		}
	};

	observe(attach);
})();
