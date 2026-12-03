import tsParser from "@typescript-eslint/parser";
import reactHooks from "eslint-plugin-react-hooks";
import prettier from "eslint-config-prettier/flat";
import {defineConfig, globalIgnores} from "eslint/config";

export default defineConfig([
	globalIgnores([
		".nodecg/",
		".nodecg-host/",
		"**/generated/",
		"dashboard/",
		"graphics/",
		"extension/",
		"bundle-analyzer/",
		"cfg/",
		"shared/dist/",
	]),
	{
		files: ["**/*.ts", "**/*.tsx"],
		languageOptions: {
			parser: tsParser,
		},
		plugins: {"react-hooks": reactHooks},
		rules: {
			// v7 の recommended で追加された React Compiler 系のルールは、既存コードの
			// 設計見直しが必要な指摘が多いため当面は warning に留める。
			...Object.fromEntries(
				Object.keys(reactHooks.configs.flat.recommended.rules).map((rule) => [
					rule,
					"warn",
				]),
			),
			"react-hooks/rules-of-hooks": "error",
			"react-hooks/exhaustive-deps": "warn",
		},
	},
	prettier,
]);
