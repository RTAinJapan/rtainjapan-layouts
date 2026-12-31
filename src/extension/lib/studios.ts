/**
 * スタジオの一覧。イベントごとに数が違うので、bundle config の `studios` で決める。
 * extension とブラウザの両方から使う。
 */

export type StudioInfo = {id: string; name: string};

const DEFAULT_STUDIOS: StudioInfo[] = [
	{id: "A", name: "A卓"},
	{id: "B", name: "B卓"},
];

/** 設定されたスタジオを順番どおりに返す。同じ id が重なっていたら最初のものだけを使う */
export const getStudios = (config: {studios?: StudioInfo[]}): StudioInfo[] => {
	const studios = config.studios?.length ? config.studios : DEFAULT_STUDIOS;
	return studios.filter(
		(studio, index) => studios.findIndex((s) => s.id === studio.id) === index,
	);
};
