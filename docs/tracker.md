# tracker 連携 (nodecg)

寄付 tracker から、スケジュール・寄付・寄付額投票を読んで replicant に入れる機能のまとめ。実装は `src/extension/tracker.ts`。

## 何をしているか

tracker の API v2 (`/api/v2/`) を使う。v1 (`/search`) は tracker 側で廃止された。

| 読むもの                                         | 方法                                                                     | 書き込む replicant                                     |
| ------------------------------------------------ | ------------------------------------------------------------------------ | ------------------------------------------------------ |
| イベントの寄付総額                               | `GET /api/v2/events/<event>/?totals` を 10 秒ごと                        | `donation-total`                                       |
| RTA・走者                                        | `GET /api/v2/events/<event>/runs/` / `talent/` を 10 秒ごと              | `schedule`、`runners`                                  |
| 寄付額投票 (選択肢のあるもの) と寄付額チャレンジ | `GET /api/v2/events/<event>/bids/` (と `runs/`) を 10 秒ごと             | `bid-war`、`bid-challenge`                             |
| コメント付きの寄付                               | `GET /api/v2/events/<event>/donations/` を 10 秒ごと                     | `donations`                                            |
| 寄付の通知                                       | WebSocket (`/ws/donations/`) で `{"amount": …, "new_total": …}` を受ける | `donation-total`。あわせて `donation` メッセージを送る |
| 解説者 (スプレッドシートの「解説応募」)          | Google Sheets API                                                        | `schedule` の `commentators`                           |

- 一覧の API は 1 ページ最大 500 件なので、`limit` / `offset` で最後のページまで読む
- 走者は RTA の `runners` に入っている。走者の `twitch` / `nico` は RTA in Japan のフォークで足した項目
- 寄付額投票は親・選択肢・寄付額チャレンジが 1 つの一覧で返る。`parent` があれば選択肢。RTA の名前と順番は入っていないので、`speedrun` (RTA の id) で RTA の一覧と突き合わせる
- 匿名の寄付の名前は `(Anonymous)` で返る
- API の型は `src/extension/tracker-api.ts`

tracker に書き込むことはない。設定は bundle config の `tracker` (`domain`、`event`、`secure`、`websocket`)。

## WebSocket の接続状況 (`tracker-websocket-status`)

ダッシュボードの「寄付tracker 接続状況」パネルに、寄付の通知を受ける WebSocket の状態を表示する。10 秒ごとの API の読み込みが成功しているかどうかは含まない。

| 表示         | `state`        | 条件                                                                     |
| ------------ | -------------- | ------------------------------------------------------------------------ |
| 未設定 (灰)  | `unconfigured` | bundle config の `tracker` か `tracker.websocket` がない。接続は行わない |
| 接続中… (黄) | `connecting`   | 起動後、最初の接続を試みている                                           |
| 接続OK (緑)  | `connected`    | 接続が確立している                                                       |
| 切断 (赤)    | `disconnected` | 切断されたか、接続できなかった。つながるまで 10 秒ごとに再接続する       |

- 切断のときは、理由 (`error`) と切れてからの時間 (`since`) も出す
- ケーブル抜けなどでは切断がすぐに検知されないため、接続中は 15 秒ごとに ping を送り、次の ping までに応答がなければ切断する。検知までは最大 30 秒かかる
- `lastMessageAt` は、起動後に寄付の通知を最後に受けた時刻

## 疑似サーバー (`src/extension/debug/fake-tracker.ts`)

tracker なしで、または寄付が始まる前に `tracker.ts` を動かして確かめるための疑似 tracker。`fake-wing.ts` や `fake-obs.ts` と同じく、単体で起動する開発用スクリプト (ビルドには含まれない)。依存パッケージを使わないので、Node.js 23.6 以降なら `node` で直接も起動できる。

```bash
npx tsx src/extension/debug/fake-tracker.ts
```

`cfg/rtainjapan-layouts.json` の `tracker` を次のようにする。

```json
"tracker": {"domain": "localhost:8080", "secure": false, "event": 1, "websocket": "/ws/donations/"}
```

### 再現している範囲

- `GET /api/v2/events/<N>/`、`runs/`、`talent/`、`bids/`、`donations/` に、`tracker.ts` が読むフィールドを持った JSON を返す。一覧は本物と同じく `limit` / `offset` でページに分ける。`<N>` は見ず、いつも同じイベントのデータを返す
- WebSocket はパスを問わず受け付け、寄付のたびに `{"amount": <金額>, "new_total": <総額>}` を全クライアントに送る
- 寄付は 10〜40 秒ごとに自動で流れる。金額、コメントの有無、匿名かどうか、寄付額投票に回すかは毎回ランダム
- 寄付額投票に寄付すると、選択肢とその親の寄付額投票の両方の金額が増える
- 状態はプロセスの中にしかない。起動し直すと初めに戻る

### データ

- 既定では架空のイベントを使う。RTA 8 本 (走者 10 人)、選択肢のある寄付額投票 2 つ、寄付額チャレンジ 2 つ
- `--from <url>` を付けると、起動時に本物の tracker (API v2) からイベント・RTA・走者・寄付額投票を 1 回だけ読む。読むのは `--event` のイベント。寄付総額と寄付額投票の金額は 0 に戻す (`--keep-totals` で残す)。読めなかったときは架空のデータで動く

### オプション

| オプション             | 既定    | 内容                                                       |
| ---------------------- | ------- | ---------------------------------------------------------- |
| `--port <port>`        | `8080`  | 待ち受けポート                                             |
| `--event <pk>`         | `1`     | イベントの pk。cfg の `tracker.event` と合わせる           |
| `--from <url>`         |         | 本物の tracker (例 `https://tracker.example.com`) から写す |
| `--keep-totals`        |         | `--from` のとき、寄付額投票の金額を 0 に戻さない           |
| `--interval <min-max>` | `10-40` | 自動の寄付の間隔 (秒)                                      |
| `--no-auto`            |         | 自動の寄付を止めた状態で始める                             |
| `-v, --verbose`        |         | 受けたリクエストをすべて表示する                           |

環境変数 `FAKE_TRACKER_FROM` / `FAKE_TRACKER_EVENT` でも `--from` / `--event` を指定できる。

### コマンド

起動中に標準入力から打つ。

| コマンド                        | 内容                                                         |
| ------------------------------- | ------------------------------------------------------------ |
| `donate <金額> [コメント]`      | 寄付する (名前は適当に付く)                                  |
| `anon <金額> [コメント]`        | 匿名で寄付する                                               |
| `bid <pk> <金額> [コメント]`    | 寄付額投票の選択肢 / 寄付額チャレンジに寄付する              |
| `bids`                          | 寄付額投票の一覧 (pk、状態、金額)                            |
| `open <pk\|all>`                | 寄付額投票を受付中 (`OPENED`) にする。選択肢も同じ状態になる |
| `close <pk\|all>`               | 寄付額投票を締切 (`CLOSED`) にする                           |
| `total <金額>`                  | 総額を書き換える (寄付は増えない)                            |
| `auto <on\|off>`                | 自動の寄付                                                   |
| `interval <秒>` / `<最小-最大>` | 自動の寄付の間隔                                             |
| `status`                        | 状態を表示                                                   |
| `reset`                         | 起動したときの状態に戻す                                     |
| `help` / `quit`                 | ヘルプ / 終了 (Ctrl-C でも終了し、WebSocket を閉じる)        |

標準入力が閉じても (パイプやバックグラウンド実行) 疑似サーバーは動き続ける。端末で Ctrl-D を押したときだけ終了する。

### 例

寄付を 2〜5 秒ごとに流して、寄付アラートやオムニバーの表示を確かめる:

```bash
npx tsx src/extension/debug/fake-tracker.ts --interval 2-5
```

本物のイベントの RTA 構成で、金額 0 から確かめる:

```bash
npx tsx src/extension/debug/fake-tracker.ts --from https://tracker.example.com --event 12
```

このときは cfg の `tracker.event` も `12` にする。
