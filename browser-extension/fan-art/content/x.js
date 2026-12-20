// X (x.com / twitter.com) の各ツイートのアクション欄 (返信・リポスト・いいね…) に
// 登録ボタンを付ける。X には API が無いので、画面の DOM から情報を読む。

(() => {
	const {textOf, observe, hasButton, createButton, markRegistered, openDialog} =
		globalThis.rtaFanArt;

	// 引用ツイートは article の中の div[role="link"] に入っている。
	// 引用元の本文・画像を拾わないように除外する。
	const isOwn = (article, element) => {
		const link = element.closest('div[role="link"]');
		return !link || !article.contains(link);
	};

	// 表示用の小さい画像 (name=small など) を大きいサイズに差し替える。
	const toLargeImageUrl = (src) => {
		const url = new URL(src);
		url.searchParams.set("name", "large");
		return url.toString();
	};

	const extract = (article) => {
		const userName = article.querySelector('[data-testid="User-Name"]');
		if (!userName) {
			throw new Error("ユーザー名の要素が見つかりません");
		}
		const links = [...userName.querySelectorAll("a[href]")];
		// 1つ目のリンクが表示名、href (/screen_name) がユーザーID
		const profileLink = links.find(
			(link) => !link.getAttribute("href").includes("/status/"),
		);
		if (!profileLink) {
			throw new Error("ユーザーIDが見つかりません");
		}
		const userId = profileLink.getAttribute("href").replace(/^\//, "");
		const name = textOf(profileLink).trim() || userId;

		const textElement = [
			...article.querySelectorAll('[data-testid="tweetText"]'),
		].find((element) => isOwn(article, element));
		const text = textElement ? textOf(textElement).trim() : "";

		const seen = new Set();
		const images = [];
		for (const img of article.querySelectorAll(
			'[data-testid="tweetPhoto"] img',
		)) {
			if (!isOwn(article, img) || !img.src.includes("pbs.twimg.com/media/")) {
				continue;
			}
			const url = toLargeImageUrl(img.src);
			if (!seen.has(url)) {
				seen.add(url);
				images.push({url, thumb: img.src});
			}
		}

		return {service: "X(twitter)", name, userId, text, images};
	};

	const attach = () => {
		for (const article of document.querySelectorAll(
			'article[data-testid="tweet"]',
		)) {
			const group = article
				.querySelector('[data-testid="reply"]')
				?.closest('[role="group"]');
			if (!group || hasButton(group)) {
				continue;
			}
			group.append(
				createButton((button) => {
					openDialog(
						() => extract(article),
						() => markRegistered(button),
					);
				}),
			);
		}
	};

	observe(attach);
})();
