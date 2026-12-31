import type {NodeCG} from "../nodecg";
import type {MessageMap} from "../../nodecg/messages";

type MessageWithError = {
	[K in keyof MessageMap]: MessageMap[K] extends {data: unknown; error: string}
		? K
		: never;
}[keyof MessageMap];

/** メッセージを処理する。失敗したら理由をログに残し、送り主にも返す */
export const listenWithError = <T extends MessageWithError>(
	nodecg: NodeCG,
	name: T,
	action: (data: MessageMap[T]["data"]) => void,
) => {
	nodecg.listenFor(name, (data, cb) => {
		let error: string | null = null;
		try {
			action(data);
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
			nodecg.log.warn(`[${name}] ${error}`);
		}
		if (cb && !cb.handled) {
			(cb as (error: string | null) => void)(error);
		}
	});
};
