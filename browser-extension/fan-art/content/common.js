// x.js / bluesky.js から使う共通部品 (登録ボタンと確認ダイアログ)。
// 同じ content_scripts のファイルはグローバルを共有するので、rtaFanArt にまとめる。

(() => {
	const BUTTON_ATTR = "data-rta-fan-art-button";

	// 本文やユーザー名の取り出し用。絵文字は <img alt="😀"> なので alt を拾う。
	const textOf = (node) => {
		let out = "";
		for (const child of node.childNodes) {
			if (child.nodeType === Node.TEXT_NODE) {
				out += child.textContent;
			} else if (child.nodeType === Node.ELEMENT_NODE) {
				if (child.tagName === "IMG") {
					out += child.getAttribute("alt") ?? "";
				} else if (child.tagName === "BR") {
					out += "\n";
				} else {
					out += textOf(child);
				}
			}
		}
		return out;
	};

	const send = (message) =>
		new Promise((resolve) => {
			chrome.runtime.sendMessage(message, (response) => {
				if (chrome.runtime.lastError) {
					resolve({ok: false, message: chrome.runtime.lastError.message});
					return;
				}
				resolve(response);
			});
		});

	// ページの DOM の変化に合わせてボタンを付け直す。
	// SPA なので、スクロールやページ遷移のたびに投稿の要素が作り直される。
	const observe = (callback) => {
		let scheduled = false;
		const run = () => {
			scheduled = false;
			callback();
		};
		new MutationObserver(() => {
			if (!scheduled) {
				scheduled = true;
				requestAnimationFrame(run);
			}
		}).observe(document.body, {childList: true, subtree: true});
		run();
	};

	const hasButton = (container) =>
		container.querySelector(`[${BUTTON_ATTR}]`) !== null;

	const createButton = (onClick) => {
		const button = document.createElement("button");
		button.setAttribute(BUTTON_ATTR, "");
		button.type = "button";
		button.textContent = "🎨 登録";
		button.title = "NodeCG にファンアートとして登録";
		Object.assign(button.style, {
			alignSelf: "center",
			margin: "0 4px",
			padding: "2px 8px",
			border: "1px solid currentColor",
			borderRadius: "9999px",
			background: "transparent",
			color: "inherit",
			font: "inherit",
			fontSize: "12px",
			lineHeight: "18px",
			whiteSpace: "nowrap",
			cursor: "pointer",
			opacity: "0.8",
		});
		button.addEventListener("click", (event) => {
			// 投稿のクリック (詳細ページへの遷移) を起こさない
			event.preventDefault();
			event.stopPropagation();
			onClick(button);
		});
		return button;
	};

	const markRegistered = (button) => {
		button.textContent = "✓ 登録済";
		button.style.opacity = "0.5";
	};

	const STYLE = `
		:host { all: initial; }
		.backdrop {
			position: fixed; inset: 0; z-index: 2147483647;
			display: flex; align-items: center; justify-content: center;
			background: rgba(0, 0, 0, 0.5);
			font-family: system-ui, sans-serif; font-size: 14px; color: #222;
		}
		.dialog {
			width: min(640px, calc(100vw - 32px)); max-height: calc(100vh - 32px);
			overflow: auto; box-sizing: border-box; padding: 16px 20px;
			background: #fff; border-radius: 12px;
			box-shadow: 0 8px 32px rgba(0, 0, 0, 0.3);
		}
		h2 { margin: 0 0 12px; font-size: 16px; }
		.images { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; }
		.images label {
			display: flex; flex-direction: column; align-items: center; gap: 4px;
			padding: 4px; border: 2px solid transparent; border-radius: 8px; cursor: pointer;
		}
		.images label:has(input:checked) { border-color: #1d9bf0; background: #e8f5fd; }
		.images img { width: 120px; height: 120px; object-fit: cover; border-radius: 4px; }
		.images .none {
			display: flex; align-items: center; justify-content: center;
			width: 120px; height: 120px; background: #eee; border-radius: 4px; color: #666;
		}
		.row { display: flex; gap: 8px; margin-bottom: 8px; }
		.field { display: flex; flex-direction: column; gap: 2px; flex: 1; }
		.field span { font-size: 12px; color: #666; }
		input[type="text"], textarea {
			box-sizing: border-box; width: 100%; padding: 6px 8px;
			border: 1px solid #ccc; border-radius: 6px; font: inherit; color: inherit;
		}
		textarea { min-height: 96px; resize: vertical; }
		.queued { display: flex; align-items: center; gap: 6px; margin: 4px 0 12px; }
		.message { min-height: 20px; margin-bottom: 8px; white-space: pre-wrap; }
		.message.error { color: #c62828; }
		.message.success { color: #2e7d32; }
		.buttons { display: flex; justify-content: flex-end; gap: 8px; }
		button {
			padding: 6px 16px; border: 1px solid #ccc; border-radius: 9999px;
			background: #fff; font: inherit; cursor: pointer;
		}
		button.primary { border-color: #1d9bf0; background: #1d9bf0; color: #fff; }
		button:disabled { opacity: 0.5; cursor: default; }
	`;

	const el = (tag, props = {}, children = []) => {
		const element = document.createElement(tag);
		Object.assign(element, props);
		element.append(...children);
		return element;
	};

	/**
	 * 確認ダイアログを開く。
	 * load は {service, name, userId, text, images: [{url, thumb}]} を返す (Promise 可)。
	 * 登録に成功したら onRegistered を呼ぶ。
	 */
	const openDialog = async (load, onRegistered) => {
		const host = document.createElement("div");
		const shadow = host.attachShadow({mode: "open"});
		// ダイアログで入力したキーが、ページのショートカット (X の「L」でいいね など)
		// として扱われないようにする。
		for (const type of ["keydown", "keyup", "keypress"]) {
			host.addEventListener(type, (event) => {
				event.stopPropagation();
				if (type === "keydown" && event.key === "Escape") {
					close();
				}
			});
		}

		const message = el("div", {className: "message"});
		const setMessage = (text, kind = "") => {
			message.textContent = text;
			message.className = `message ${kind}`;
		};
		const dialog = el("div", {className: "dialog"}, [
			el("h2", {textContent: "ファンアート登録"}),
			message,
		]);
		const backdrop = el("div", {className: "backdrop"}, [dialog]);
		backdrop.addEventListener("click", (event) => {
			event.stopPropagation();
			if (event.target === backdrop) {
				close();
			}
		});
		shadow.append(el("style", {textContent: STYLE}), backdrop);
		document.body.append(host);

		const close = () => host.remove();

		setMessage("投稿を読み込んでいます…");
		let data;
		try {
			data = await load();
		} catch (error) {
			setMessage(
				`投稿の情報を取得できませんでした: ${error?.message ?? error}`,
				"error",
			);
			dialog.append(
				el("div", {className: "buttons"}, [
					el("button", {textContent: "閉じる", onclick: close}),
				]),
			);
			return;
		}
		setMessage("");

		const imageOptions = [...data.images, null].map((image, index) => {
			const radio = el("input", {
				type: "radio",
				name: "image",
				value: image?.url ?? "",
				checked: index === 0,
			});
			const preview = image
				? el("img", {src: image.thumb ?? image.url, alt: ""})
				: el("div", {className: "none", textContent: "画像なし"});
			return el("label", {}, [preview, radio]);
		});
		const nameInput = el("input", {type: "text", value: data.name});
		const userIdInput = el("input", {type: "text", value: data.userId});
		const textInput = el("textarea", {value: data.text});
		const queuedInput = el("input", {type: "checkbox"});
		const submitButton = el("button", {
			className: "primary",
			textContent: "登録",
		});
		const cancelButton = el("button", {
			textContent: "キャンセル",
			onclick: close,
		});

		message.before(
			el("div", {className: "images"}, imageOptions),
			el("div", {className: "row"}, [
				el("label", {className: "field"}, [
					el("span", {textContent: "ユーザー名"}),
					nameInput,
				]),
				el("label", {className: "field"}, [
					el("span", {textContent: `ユーザーID (${data.service})`}),
					userIdInput,
				]),
			]),
			el("label", {className: "field"}, [
				el("span", {textContent: "本文"}),
				textInput,
			]),
			el("label", {className: "queued"}, [
				queuedInput,
				el("span", {textContent: "登録と同時にキューに追加する"}),
			]),
		);
		dialog.append(
			el("div", {className: "buttons"}, [cancelButton, submitButton]),
		);
		submitButton.focus();

		submitButton.addEventListener("click", async () => {
			const image =
				shadow.querySelector('input[name="image"]:checked')?.value ?? "";
			const fanArt = {
				service: data.service,
				name: nameInput.value.trim(),
				userId: userIdInput.value.trim(),
				text: textInput.value.trim(),
				queued: queuedInput.checked,
			};
			if (image) {
				fanArt.image = image;
			}
			submitButton.disabled = true;
			setMessage("登録しています…");
			const result = await send({type: "register", fanArt});
			if (result?.ok) {
				setMessage("登録しました", "success");
				onRegistered?.();
				setTimeout(close, 800);
				return;
			}
			submitButton.disabled = false;
			setMessage(
				`登録できませんでした: ${result?.message ?? "不明なエラー"}`,
				"error",
			);
			if (result?.needsSetup && !shadow.querySelector(".open-options")) {
				cancelButton.before(
					el("button", {
						className: "open-options",
						textContent: "設定を開く",
						onclick: () => send({type: "openOptions"}),
					}),
				);
			}
		});
	};

	globalThis.rtaFanArt = {
		textOf,
		send,
		observe,
		hasButton,
		createButton,
		markRegistered,
		openDialog,
	};
})();
