// 寄付 tracker の API v2 (`/api/v2/`) の型。tracker.ts が読むフィールドだけを書く。
// 実物は tracker の `tracker/api/serializers.py` を参照。

/** 一覧の API が返す形 (limit / offset でページ分けされる。1 ページ最大 500 件) */
export type TrackerPage<T> = {
	count: number;
	next: string | null;
	previous: string | null;
	results: T[];
};

/** `GET /api/v2/events/<id>/?totals` */
export type TrackerEvent = {
	type: "event";
	id: number;
	short: string;
	name: string;
	/** `?totals` を付けたときだけ値が入る。`donation_total` と同じ */
	amount: number | null;
	donation_total: number | null;
	donation_count: number | null;
};

/** `GET /api/v2/events/<id>/talent/` と、RTA の `runners` の中身 */
export type TrackerTalent = {
	type: "talent";
	id: number;
	name: string;
	stream: string;
	twitter: string;
	youtube: string;
	/** RTA in Japan のフォークで追加した項目 */
	twitch: string;
	/** RTA in Japan のフォークで追加した項目 */
	nico: string;
	platform: string;
	pronouns: string;
};

/** `GET /api/v2/events/<id>/runs/` */
export type TrackerRun = {
	type: "speedrun";
	id: number;
	name: string;
	display_name: string;
	twitch_name: string;
	category: string;
	console: string;
	release_year: number | null;
	/** "1:35:00" の形 */
	run_time: string;
	setup_time: string;
	/** バックアップのゲームは null */
	order: number | null;
	runners: TrackerTalent[];
};

/** `GET /api/v2/events/<id>/bids/`。親の寄付額投票、選択肢、寄付額チャレンジがすべて入る */
export type TrackerBid = {
	type: "bid";
	id: number;
	name: string;
	/** RTA の id。RTA に紐付かない寄付額投票は null */
	speedrun: number | null;
	/** 選択肢のときは親の寄付額投票の id */
	parent: number | null;
	state: "OPENED" | "CLOSED" | string;
	goal: number | null;
	total: number;
	count: number;
	istarget: boolean;
};

/** `GET /api/v2/events/<id>/donations/`。決済が済んだものだけが返る */
export type TrackerDonation = {
	type: "donation";
	id: number;
	/** 匿名のときは "(Anonymous)" */
	donor_name: string;
	amount: number;
	/** 承認済みのコメントのときだけ入る */
	comment?: string;
	commentstate: string;
	timereceived: string;
};

/** 匿名の寄付の donor_name */
export const ANONYMOUS_DONOR = "(Anonymous)";
