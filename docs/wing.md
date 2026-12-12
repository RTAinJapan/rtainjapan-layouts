# WING 連携 (nodecg)

BEHRINGER WING (デジタルミキサー) と通信して、配信グラフィクスの nameplate を光らせる機能のまとめ。

シーン切替に合わせてフェーダーを動かす機能は [scene-switch.md](./scene-switch.md) を参照。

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
  - OSC イベント購読 (`/*S`) は使わない。購読は卓全体で 1 クライアントだけなので、他のツールと取り合いになる (下記「他のツールとの共存」)。ポーリングで 0.5 秒以内に反映されるので購読は不要
- メーターが 5 秒途絶えたら `connecting` に戻してマイク発光を消す
- 接続先 / ポートが変わったら張り直し、それ以外の設定変更は再計算のみ

### 実機で分かったこと (FW 2.x)

- OSC の数値応答は `[表示文字列, 正規化値, 実値]` の 3 引数。実値 (最後の数値) を使う
- OSC のチャンネル番号は 1 始まり、メーター要求のインデックスは 0 始まり
- 配信 Main への送り `/ch/N/main/M/{on,lvl}` は運用中ずっと一定だった (フェーダーとミュートで出し入れしている)。そのため on-air 判定には使わず `$mute` / `$fdr` で判定している。`mainOn` / `mainLvl` は将来の厳密化用に読み続けている

## 疑似サーバー (`src/extension/debug/fake-wing.ts`)

実機なしで `wing.ts` を動かして確かめるための疑似 WING。`src/extension/debug/fake-tracker-socket.ts` と同じく、単体で起動する開発用スクリプト (ビルドには含まれない)。

```bash
npx tsx src/extension/debug/fake-wing.ts
```

起動したら、ダッシュボード「WING 連携」で接続先を `127.0.0.1` にする (ポートは既定のまま)。`audio-status.state` が `receiving` になれば繋がっている。

### 再現している範囲

- TCP 2222: `wing.ts` が送るメーター要求 (受信ポート宣言 `d3`、要求 / 延長 `d4`、コレクション `dc a0 … de`) を解釈し、要求されたチャンネルのメーターを約 20Hz で UDP に送る
  - 送り先は TCP で繋いできた相手の、宣言されたポート (既定 14135)
  - パケットは `report id (4B BE)` + チャンネルごとに int16 BE × 8 (1/256 dB)。input L/R にマイクのレベル、output L/R にフェーダーとミュートを反映した値を入れる
  - 5 秒延長がなければ送るのをやめる (実機と同じタイムアウト)
- UDP 2223 (OSC): 引数なしの問い合わせに `[表示文字列, 正規化値, 実値]` で答える
  - `/ch/N/$fdr`・`/ch/N/fdr`・`/ch/N/main/M/lvl` は `,sff` (例: `"-0.5" 0.736328 -0.546875`)。正規化値は実機の例に合わせた区分線形のフェーダーカーブ
  - `/ch/N/$mute`・`/ch/N/mute`・`/ch/N/main/M/on` は `,sfi` (例: `"ON" 1.0 1`)
  - 数値を 1 つ付けて送ると値を変える (例: `/ch/25/mute i 1`、`/ch/25/fdr f -10`)。実機では `$` 付きは読み取り専用だが、疑似サーバーではどちらでも変えられる
  - `aux` (1〜8)・`bus` (1〜16)・`main` (1〜4)・`mtx` (1〜8)・`dca` (1〜16) のフェーダーとミュートも同じように読み書きできる (例: `/bus/3/fdr`)。メーターは持たない
  - `/?` には卓の情報 (`WING,127.0.0.1,FAKE-WING,…`) を返す
  - 疑似サーバー独自の `/fake/ch/N/level f <dB>` でマイクのレベルを変えられる
- チャンネルは 1〜40、Main は 1〜4。初期状態は全 ch 無音 (-128 dB)・ミュート解除・フェーダー最下 (-oo)・Main 送り ON / 0 dB

### オプション

| オプション            | 既定             | 内容                                                                    |
| --------------------- | ---------------- | ----------------------------------------------------------------------- |
| `--bind <addr>`       | `0.0.0.0`        | 待ち受けアドレス                                                        |
| `--tcp-port <port>`   | `2222`           | メーター要求の TCP ポート                                               |
| `--osc-port <port>`   | `2223`           | OSC の UDP ポート                                                       |
| `--meter-host <addr>` | TCP の相手       | メーターの送り先ホスト                                                  |
| `--meter-port <port>` | 宣言されたポート | メーターの送り先ポート (宣言を無視して固定する)                         |
| `--interval <ms>`     | `50`             | メーターの送信間隔                                                      |
| `-e, --exec <cmd>`    |                  | 起動時に実行するコマンド。複数回指定できる                              |
| `--scenario <file>`   |                  | 起動時にコマンドを 1 行ずつ実行する。`wait <ms>` で待つ。`#` はコメント |
| `--loop`              |                  | `--scenario` を繰り返す                                                 |
| `-v, --verbose`       |                  | 受信した OSC とメーター要求の延長を表示する                             |

ポートを変えたときは、`audio-config` の `tcpPort` / `oscPort` / `meterRecvPort` も合わせる。

### コマンド

起動中に標準入力から打つ (`--exec` と `--scenario` も同じ書式)。`<ch>` は `1`、`1,3`、`1-4`、`all` のように書ける。

| コマンド                        | 内容                                                             |
| ------------------------------- | ---------------------------------------------------------------- |
| `level <ch> <dB>`               | マイクのレベル (dBFS)。`silent` で無音                           |
| `mute <ch> <on\|off>`           | ミュート                                                         |
| `fdr <ch> <dB>`                 | フェーダー。`-oo` で最下                                         |
| `fdr <strip> <dB>`              | ch 以外のフェーダー。`<strip>` は `bus/3` `dca/1` のように書く   |
| `main <ch> <1-4> on <on\|off>`  | Main への送り ON/OFF                                             |
| `main <ch> <1-4> lvl <dB>`      | Main への送りレベル                                              |
| `talk <ch> <onMs> <offMs> [dB]` | 喋る (既定 -20 dB) / 黙る を繰り返す。`level` か `stop` で止まる |
| `stop <ch>`                     | `talk` を止めて無音にする                                        |
| `status [ch]`                   | 状態を表示 (省略時は初期状態から変わった ch)                     |
| `clients`                       | 接続中のクライアントと、メーター要求の内容を表示                 |
| `help` / `quit`                 | ヘルプ / 終了 (Ctrl-C でも終了し、ソケットを閉じる)              |

標準入力が閉じても (パイプやバックグラウンド実行) 疑似サーバーは動き続ける。端末で Ctrl-D を押したときだけ終了する。

### 例

A 卓の既定 (走者 1-4 / 解説 5-6 / ゲーム 25-28) で、走者 1 と解説 5 が交互に喋り、ゲーム 25 だけ配信に乗っている状態:

```bash
npx tsx src/extension/debug/fake-wing.ts -e "talk 1 1500 1500 -20" -e "talk 5 700 2300 -25" -e "fdr 25-28 0" -e "mute 26-28 on"
```

シナリオファイルの例:

```text
# scenario.txt
fdr 25 0
level 1 -20     # 走者 1 が喋る
wait 2000
level 1 silent  # 黙る
mute 25 on      # ゲーム 25 をミュート
wait 2000
mute 25 off
```

```bash
npx tsx src/extension/debug/fake-wing.ts --scenario scenario.txt --loop
```

OSC の応答を手で確かめるとき、`oscsend` は送信元ポートが毎回変わり応答を受け取れないので、`socat` で中継して `oscdump` に返す:

```bash
oscdump 9000
```

```bash
socat UDP4-DATAGRAM:127.0.0.1:2223,bind=127.0.0.1:9002 UDP4-DATAGRAM:127.0.0.1:9000,bind=127.0.0.1:9001
```

```bash
oscsend 127.0.0.1 9001 '/ch/25/$fdr'
```

`oscdump` に `/ch/25/$fdr sff "0.0" 0.750000 0.000000` のように出る (`oscdump` の出力をファイルに書くときは `stdbuf -oL oscdump 9000` にしないとすぐには書かれない)。

## 他のツールとの共存

- **OSC イベント購読は WING 全体で 1 クライアントだけ** (最後に要求したものが奪う)。購読に頼る機能を足すと、他のツールの購読を奪う / 奪われる
- 同じ PC で他のツールもメーターを受信する場合は、受信ポートが衝突しないように別の番号にする
- WING の TCP 接続は最大 16
