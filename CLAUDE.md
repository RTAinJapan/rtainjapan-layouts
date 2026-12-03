# rtainjapan-layouts

RTA in Japan の配信レイアウト (NodeCG バンドル)。

## コマンド

```sh
npm install
npm run dev          # 開発 (スキーマ型生成 / tsc / vite / nodecg を並列で watch)
npm test             # スキーマ型生成 + prettier + eslint + tsc
npm run build        # vite build
npm run format       # prettier --write
```

CI (`.github/workflows/ci.yml`) は prettier / schema-types / lint / tsc / build と、グラフィクスのスクリーンショット回帰を回す。

## 構成

- `src/extension/`: NodeCG extension (サーバ側)
- `src/browser/dashboard/`: ダッシュボード、`src/browser/graphics/`: 配信グラフィクス
- `schemas/*.json`: replicant のスキーマ。変更したら `npm run schema-types` (`src/nodecg/generated/` に型が出る)
- `configschema.json`: バンドル設定のスキーマ

## WING (ミキサー) 連携

WING 関連の作業の前に [docs/wing.md](docs/wing.md) を読むこと。通信仕様は別リポジトリ [RTAinJapan/wing-routing-monitor の docs/wing-protocol.md](https://github.com/RTAinJapan/wing-routing-monitor/blob/main/docs/wing-protocol.md) にまとめてある。
