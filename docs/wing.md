# WING 連携 (nodecg)

BEHRINGER WING (デジタルミキサー) と通信して、配信グラフィクスの nameplate を光らせる機能のまとめ。

- WING の通信仕様そのもの (OSC / メーター / 落とし穴 / 実機確認状況) は **[RTAinJapan/wing-routing-monitor の docs/wing-protocol.md](https://github.com/RTAinJapan/wing-routing-monitor/blob/main/docs/wing-protocol.md)** にまとめてある。WING 関連の作業ではそちらも読むこと
- 出力先 × 入力のセンド状況を一覧表示する別アプリ [wing-routing-monitor](https://github.com/RTAinJapan/wing-routing-monitor) も同じ WING に同時に繋いで使う (下記「他のツールとの共存」)

## 何をしているか

| 表示                                                                          | 判定方法                                                                                    |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| 走者 / 解説が喋っている → マイクアイコン発光                                  | その人のマイク ch の **入力メーター** (L/R の大きい方) が閾値以上。ヒステリシス + hold あり |
| 走者のゲーム音が配信に乗っている → サウンドアイコン発光 (race レイアウトのみ) | ゲーム音 ch の **`$mute == 0` かつ `$fdr > mainSendThresholdDb`**                           |

## ファイル

| ファイル                                             | 役割                                                                                                        |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `src/extension/wing.ts`                              | WING との通信と判定。`audio-active` / `audio-status` を更新                                                 |
| `src/extension/schedule.ts` (`seekToNextRun`)        | 「次へ」で `audio-assignment` の next → current 繰り上げ                                                    |
| `src/browser/dashboard/views/wing-audio.tsx`         | ダッシュボード「WING 連携」パネル。接続先・閾値・卓 (A/B) プリセットの設定。鉛筆で編集開始 → チェックで確定 |
| `src/browser/dashboard/components/schedule/edit.tsx` | 「編集：現在/次のゲーム」モーダル内で、卓の選択と走者・解説・ゲーム音の ch 入力                             |
| `src/browser/graphics/components/lib/hooks.ts`       | `useAudioActive(kind, index)` / `useGameOnAir(index)`                                                       |
| `src/browser/graphics/components/nameplate/`         | `glow` / `gameOnAir` を受けてアイコンを光らせる                                                             |
| `schemas/audio-*.json`                               | replicant のスキーマ (型は `npm run schema-types` で生成)                                                   |

## Replicant

| 名前               | 永続           | 内容                                                                                                                                                                                                           |
| ------------------ | -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `audio-config`     | ○              | 接続先 (`address`, `tcpPort` 2222, `oscPort` 2223, `meterRecvPort` 14135)、閾値 (`thresholdDb` -40, `hysteresisDb` 3, `holdMs` 300, `mainSendThresholdDb` -60)、`streamingMainIndex`、卓プリセット `decks.A/B` |
| `audio-assignment` | ○              | `current` / `next` それぞれ `{deck, runners[], commentators[], games[]}`。値は WING の ch 番号 (1..40)、-1 = 未割当。index は run の runner / commentator の index に対応                                      |
| `audio-active`     | 起動時リセット | `{runners: bool[], commentators: bool[], games: bool[]}`。グラフィクスが購読                                                                                                                                   |
| `audio-status`     | 起動時リセット | `{state, address, lastReceivedAt}`。state は `unconfigured` (IP 未設定) / `connecting` (メーター未着) / `receiving` (受信中)                                                                                   |

卓プリセットの既定値: A 卓 走者 1-4 / 解説 5-6 / ゲーム 25-28、B 卓 走者 13-16 / 解説 17-18 / ゲーム 29-32。

## 運用の流れ

1. イベント前: ダッシュボード「WING 連携」で WING の IP と卓プリセットを設定 (以後は触らない)
2. 各 run のセットアップ時: 「編集：次のゲーム」で卓 (A/B) を選ぶとプリセットの ch が流し込まれる。必要なら人ごとに ch を直す
3. 「次へ」で run が進むと `audio-assignment.next` が `current` に繰り上がり、`wing.ts` が監視 ch を張り替える
   - 「前へ」や任意ジャンプでは繰り上がらない (割り当ては手で直す)

## 通信の実装 (`wing.ts`)

- マイク: TCP 2222 でメーター要求 (report id `2`) → UDP `meterRecvPort` (既定 14135) に約 20Hz。3 秒ごとに延長
- ゲーム音: OSC で `/ch/N/$mute` `/ch/N/$fdr` (と `/ch/N/main/M/{on,lvl}`) を 500ms ごとにポーリング
- メーターが 5 秒途絶えたら `connecting` に戻してマイク発光を消す
- 接続先 / ポートが変わったら張り直し、それ以外の設定変更は再計算のみ

### 実機で分かったこと (FW 2.x)

- OSC の数値応答は `[表示文字列, 正規化値, 実値]` の 3 引数。実値 (最後の数値) を使う
- OSC のチャンネル番号は 1 始まり、メーター要求のインデックスは 0 始まり
- 配信 Main への送り `/ch/N/main/M/{on,lvl}` は運用中ずっと一定だった (フェーダーとミュートで出し入れしている)。そのため on-air 判定には使わず `$mute` / `$fdr` で判定している。`mainOn` / `mainLvl` は将来の厳密化用に読み続けている

## 他のツールとの共存

- **OSC イベント購読は WING 全体で 1 クライアントだけ** (最後に要求したものが奪う)。購読に頼る機能を足すと、他のツールの購読を奪う / 奪われる
- メーター受信ポートは PC ごとに別にする。wing-routing-monitor は既定 14136 なので同じ PC でも衝突しない
- WING の TCP 接続は最大 16

## 既知の問題

- `wing.ts` は OSC 購読を `"/*S~"` という文字列で送っている。仕様書の `~` は NUL バイトの表記なので正しいアドレスは `/*S`。おそらく購読は効いておらず、実際の値更新は 500ms ポーリングで行われている (ポーリングがあるので現状の動作に支障はない)。直す場合は上記「他のツールとの共存」に注意
