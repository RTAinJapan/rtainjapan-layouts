/**
 * 席のタブレットの色。RTA in Japan Summer の配信レイアウトとスケジュールページに合わせ、
 * 青から紺の地に、白い枠線と黄色の区切り線を使う。
 * 音の種類では色を分けず、色は「自分」「操作中」「ミュート中」を示すのに使う
 */
export const palette = {
	// 背景。上から下へ
	sky: "#2486cd",
	blue: "#285a96",
	navy: "#142046",
	// 枠の中
	panelTop: "#12365a",
	panelBottom: "#142046",
	text: "#ffffff",
	subtext: "#d3e4f4",
	frame: "#ffffff",
	outline: "#7e9cc0",
	accent: "#ffff52",
	mute: "#e50012",
	slot: "#050a18",
	tick: "#7e9cc0",
};

// 配信レイアウトの背景に散っている三角形
const TRIANGLES: Array<[points: string, color: string]> = [
	// 左上は席と名前が出るので空けておく
	["690,44 718,38 706,62", "#1c6fb2"],
	["796,12 810,30 788,32", "#58b4ea"],
	["905,50 921,34 930,58", "#1c6fb2"],
	["1080,10 1108,18 1088,34", "#4aa9e4"],
	["1000,14 1012,8 1010,24", "#58b4ea"],
	["8,250 20,232 26,258", "#3b7fc0"],
	["1262,310 1276,298 1274,322", "#3b7fc0"],
	["4,560 16,552 14,574", "#2d5c97"],
	["1264,640 1274,622 1278,646", "#2d5c97"],
	["330,790 350,778 348,798", "#2d5c97"],
	["900,786 912,794 896,799", "#2d5c97"],
];
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 800" preserveAspectRatio="xMidYMin slice">${TRIANGLES.map(
	([points, color]) => `<polygon points="${points}" fill="${color}"/>`,
).join("")}</svg>`;

export const pageBackground = `url("data:image/svg+xml,${encodeURIComponent(svg)}") center top / cover no-repeat, linear-gradient(180deg, ${palette.sky} 0%, ${palette.blue} 30%, ${palette.navy} 100%)`;
export const panelBackground = `linear-gradient(180deg, ${palette.panelTop}, ${palette.panelBottom})`;
