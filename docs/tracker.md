# tracker 連携 (nodecg)

寄付 tracker から、スケジュール・寄付・入札を読んで replicant に入れる機能のまとめ。実装は `src/extension/tracker.ts`。

## 何をしているか

tracker の API v2 (`/api/v2/`) を使う。v1 (`/search`) は tracker 側で廃止された。

| 読むもの                                | 方法                                                                     | 書き込む replicant                                     |
| --------------------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------ |
| イベントの寄付総額                      | `GET /api/v2/events/<event>/?totals` を 10 秒ごと                        | `donation-total`                                       |
| ラン・走者                              | `GET /api/v2/events/<event>/runs/` / `talent/` を 10 秒ごと              | `schedule`、`runners`                                  |
| 入札 (選択肢のあるもの) とチャレンジ    | `GET /api/v2/events/<event>/bids/` (と `runs/`) を 10 秒ごと             | `bid-war`、`bid-challenge`                             |
| コメント付きの寄付                      | `GET /api/v2/events/<event>/donations/` を 10 秒ごと                     | `donations`                                            |
| 寄付の通知                              | WebSocket (`/ws/donations/`) で `{"amount": …, "new_total": …}` を受ける | `donation-total`。あわせて `donation` メッセージを送る |
| 解説者 (スプレッドシートの「解説応募」) | Google Sheets API                                                        | `schedule` の `commentators`                           |

- 一覧の API は 1 ページ最大 500 件なので、`limit` / `offset` で最後のページまで読む
- 走者はランの `runners` に入っている。走者の `twitch` / `nico` は RTA in Japan のフォークで足した項目
- 入札は親・選択肢・チャレンジが 1 つの一覧で返る。`parent` があれば選択肢。ランの名前と順番は入っていないので、`speedrun` (ランの id) でランの一覧と突き合わせる
- 匿名の寄付の名前は `(Anonymous)` で返る
- API の型は `src/extension/tracker-api.ts`

tracker に書き込むことはない。設定は bundle config の `tracker` (`domain`、`event`、`secure`、`websocket`)。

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
- 寄付は 10〜40 秒ごとに自動で流れる。金額、コメントの有無、匿名かどうか、入札に回すかは毎回ランダム
- 入札に寄付すると、選択肢とその親の入札の両方の金額が増える
- 状態はプロセスの中にしかない。起動し直すと初めに戻る

### データ

- 既定では架空のイベントを使う。ラン 8 本 (走者 10 人)、選択肢のある入札 2 つ、チャレンジ 2 つ
- `--from <url>` を付けると、起動時に本物の tracker (API v2) からイベント・ラン・走者・入札を 1 回だけ読む。読むのは `--event` のイベント。寄付総額と入札の金額は 0 に戻す (`--keep-totals` で残す)。読めなかったときは架空のデータで動く

### オプション

| オプション             | 既定    | 内容                                                       |
| ---------------------- | ------- | ---------------------------------------------------------- |
| `--port <port>`        | `8080`  | 待ち受けポート                                             |
| `--event <pk>`         | `1`     | イベントの pk。cfg の `tracker.event` と合わせる           |
| `--from <url>`         |         | 本物の tracker (例 `https://tracker.example.com`) から写す |
| `--keep-totals`        |         | `--from` のとき、入札の金額を 0 に戻さない                 |
| `--interval <min-max>` | `10-40` | 自動の寄付の間隔 (秒)                                      |
| `--no-auto`            |         | 自動の寄付を止めた状態で始める                             |
| `-v, --verbose`        |         | 受けたリクエストをすべて表示する                           |

環境変数 `FAKE_TRACKER_FROM` / `FAKE_TRACKER_EVENT` でも `--from` / `--event` を指定できる。

### コマンド

起動中に標準入力から打つ。

| コマンド                        | 内容                                                   |
| ------------------------------- | ------------------------------------------------------ |
| `donate <金額> [コメント]`      | 寄付する (名前は適当に付く)                            |
| `anon <金額> [コメント]`        | 匿名で寄付する                                         |
| `bid <pk> <金額> [コメント]`    | 入札の選択肢 / チャレンジに寄付する                    |
| `bids`                          | 入札の一覧 (pk、状態、金額)                            |
| `open <pk\|all>`                | 入札を受付中 (`OPENED`) にする。選択肢も同じ状態になる |
| `close <pk\|all>`               | 入札を締切 (`CLOSED`) にする                           |
| `total <金額>`                  | 総額を書き換える (寄付は増えない)                      |
| `auto <on\|off>`                | 自動の寄付                                             |
| `interval <秒>` / `<最小-最大>` | 自動の寄付の間隔                                       |
| `status`                        | 状態を表示                                             |
| `reset`                         | 起動したときの状態に戻す                               |
| `help` / `quit`                 | ヘルプ / 終了 (Ctrl-C でも終了し、WebSocket を閉じる)  |

標準入力が閉じても (パイプやバックグラウンド実行) 疑似サーバーは動き続ける。端末で Ctrl-D を押したときだけ終了する。

### 例

寄付を 2〜5 秒ごとに流して、寄付アラートやオムニバーの表示を確かめる:

```bash
npx tsx src/extension/debug/fake-tracker.ts --interval 2-5
```

本物のイベントのラン構成で、金額 0 から確かめる:

```bash
npx tsx src/extension/debug/fake-tracker.ts --from https://tracker.example.com --event 12
```

このときは cfg の `tracker.event` も `12` にする。
