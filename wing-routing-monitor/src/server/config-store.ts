import fs from "node:fs";
import path from "node:path";
import {createDefaultConfig, normalizeConfig} from "../shared/config";
import type {AppConfig} from "../shared/types";

/** 設定 JSON の読み書き。書き込みは一時ファイル経由で行い、途中で落ちても壊れないようにする */
export class ConfigStore {
	constructor(readonly filePath: string) {}

	load(): AppConfig {
		try {
			const text = fs.readFileSync(this.filePath, "utf8");
			return normalizeConfig(JSON.parse(text));
		} catch (err) {
			if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
				// 壊れたファイルは退避して既定値で起動
				const backup = `${this.filePath}.broken-${Date.now()}`;
				try {
					fs.renameSync(this.filePath, backup);
				} catch {
					/* noop */
				}
			}
			const def = createDefaultConfig();
			this.save(def);
			return def;
		}
	}

	save(config: AppConfig) {
		fs.mkdirSync(path.dirname(this.filePath), {recursive: true});
		const tmp = `${this.filePath}.tmp`;
		fs.writeFileSync(tmp, JSON.stringify(config, null, "\t") + "\n", "utf8");
		fs.renameSync(tmp, this.filePath);
	}
}
