const input = document.getElementById("nodecgUrl");
const saveButton = document.getElementById("save");
const status = document.getElementById("status");

const setStatus = (text, kind = "") => {
	status.textContent = text;
	status.className = kind;
};

const normalize = (value) => {
	const url = new URL(value.trim());
	if (url.protocol !== "http:" && url.protocol !== "https:") {
		throw new Error("http:// か https:// で始まる URL にしてください");
	}
	return url.origin;
};

const testConnection = async (origin) => {
	setStatus("接続テスト中…");
	try {
		const res = await fetch(new URL("/fan-art", origin));
		if (!res.ok) {
			throw new Error(
				res.status === 404
					? "HTTP 404 (rtainjapan-layouts が古いか、URL が違います)"
					: `HTTP ${res.status}`,
			);
		}
		const body = await res.json();
		setStatus(
			`保存しました。NodeCG に接続できました (登録済みのツイート: ${body.count}件)`,
			"success",
		);
	} catch (error) {
		setStatus(
			`保存しましたが、NodeCG に接続できませんでした: ${error.message ?? error}`,
			"error",
		);
	}
};

chrome.storage.local.get("nodecgUrl").then(({nodecgUrl}) => {
	if (nodecgUrl) {
		input.value = nodecgUrl;
	}
});

saveButton.addEventListener("click", () => {
	let origin;
	try {
		origin = normalize(input.value);
	} catch (error) {
		setStatus(`URL が正しくありません: ${error.message}`, "error");
		return;
	}
	// アクセス許可のダイアログはクリック直後 (await より前) に出す必要がある。
	// マッチパターンはポートを区別しないので、ホスト名だけで許可を取る。
	const {protocol, hostname} = new URL(origin);
	chrome.permissions
		.request({origins: [`${protocol}//${hostname}/*`]})
		.then(async (granted) => {
			if (!granted) {
				setStatus("アクセスが許可されなかったため、保存していません", "error");
				return;
			}
			input.value = origin;
			await chrome.storage.local.set({nodecgUrl: origin});
			await testConnection(origin);
		});
});
