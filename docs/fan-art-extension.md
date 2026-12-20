# ファンアート登録 (ブラウザ拡張機能と API)

X / Bluesky の投稿の横に「🎨 登録」ボタンを出し、押すとユーザー名・ユーザーID・本文・画像URLを読み取って NodeCG のファンアート・ツイート (`tweets-temp`) に登録する仕組み。ダッシュボードの「ツイート」パネルへ手でコピーしていた作業の代わりになる。

- 拡張機能: `browser-extension/fan-art/` (Chrome / Edge 用、Manifest V3。ビルド不要)
- API: `src/extension/fan-art-api.ts`

## 使い方

### インストール (登録作業をする PC で一度だけ)

1. このリポジトリの `browser-extension/fan-art` フォルダを PC に置く
2. Chrome で `chrome://extensions` を開き、右上の「デベロッパー モード」をオンにする
3. 「パッケージ化されていない拡張機能を読み込む」で `browser-extension/fan-art` フォルダを選ぶ
4. 設定画面が開くので (開かなければ拡張機能のアイコンをクリック)、NodeCG の URL (例: `http://192.168.0.10:9090`) を入れて「保存して接続テスト」を押す
5. そのホストへのアクセス許可を求められるので許可する。「NodeCG に接続できました」と出れば完了

Edge でも `edge://extensions` から同じ手順で入れられる。

### 登録

1. X (x.com) か Bluesky (bsky.app) で、ファンアートの投稿を表示する (タイムライン・検索結果・投稿の詳細ページのどれでもよい)
2. 返信・リポスト・いいねなどが並ぶ欄の右端にある「🎨 登録」を押す
3. 確認ダイアログで、使う画像 (複数枚あるときはどれか1枚、または「画像なし」) を選び、必要ならユーザー名や本文を直す
4. 「登録」を押す。「登録しました」と出れば、ダッシュボードのツイート一覧に追加されている

「登録と同時にキューに追加する」にチェックを入れると、ダッシュボードでキューに追加する操作も省ける。同じ画像URLはダッシュボードと同じく二重に登録できない (「該当の画像URLは登録済です」と出る)。

## しくみ

```
x.com / bsky.app のページ (https)
  └ コンテンツスクリプト: ボタンとダイアログを出し、投稿の情報を読む
       │ chrome.runtime.sendMessage
       ▼
拡張機能のバックグラウンド (service worker)
  ├ POST http://<NodeCG>/fan-art  → tweets-temp に追加
  └ (Bluesky のみ) public.api.bsky.app から投稿を取得
```

- https のページから http の NodeCG へは、ページの中から直接送れない (Mixed Content やローカルネットワークへのアクセス制限、CORS で止められる)。そのため通信はすべて拡張機能のバックグラウンドから行う。拡張機能のオリジン (`chrome-extension://…`) はこれらの制限を受けず、設定画面で許可したホストには CORS も掛からない
- NodeCG のホストへのアクセス許可が無いと、POST 自体は届いて登録されるのに結果が読めず失敗に見える。二重登録を防ぐため、許可が無いときは送らずに設定画面へ案内する
- X には自由に使える API が無いので、画面の DOM から読む。X の画面の作りが変わると読めなくなることがある。その場合は `content/x.js` のセレクター (`article[data-testid="tweet"]`、`[data-testid="User-Name"]`、`[data-testid="tweetText"]`、`[data-testid="tweetPhoto"]`) を直す。画像は表示用の小さいサイズの URL を `name=large` に差し替えて登録する
- Bluesky は DOM からは投稿の URL (handle と投稿 ID) だけを読み、表示名・本文・画像は公開 API (`app.bsky.feed.getPosts`) から取る。画像はフルサイズ (`feed_fullsize`) の URL を登録する
- 引用された投稿の本文や画像は拾わない

## API

NodeCG と同じポートに `/fan-art` としてマウントされる。NodeCG のログイン機能を有効にしていても、この API には認証が掛からない (`/playing-music` と同じ)。他のサイトのページから勝手に叩かれないよう、CORS ヘッダーは返さず、JSON (`Content-Type: application/json`) 以外の送信は受け付けない。

### `GET /fan-art`

接続テスト用。`{"ok": true, "count": <登録済みのツイート数>}` を返す。

### `POST /fan-art`

```json
{
	"name": "表示名",
	"userId": "screen_name",
	"service": "X(twitter)",
	"text": "本文",
	"image": "https://pbs.twimg.com/media/xxxx?format=jpg&name=large",
	"queued": false
}
```

| フィールド | 必須 | 内容                                                           |
| ---------- | ---- | -------------------------------------------------------------- |
| `name`     | ○    | ユーザー名 (表示名)                                            |
| `userId`   | ○    | ユーザーID。先頭の `@` は取り除く                              |
| `service`  | ○    | `X(twitter)` か `Bluesky`                                      |
| `text`     |      | 本文。画像があれば空でもよい                                   |
| `image`    |      | 画像URL (http/https)。省くと画像なしのツイートとして登録される |
| `queued`   |      | `true` なら登録と同時にキューに入れる。省略時は `false`        |

| ステータス | 意味                                                |
| ---------- | --------------------------------------------------- |
| 201        | 登録した                                            |
| 400        | 入力が正しくない。`error` に理由が入る              |
| 409        | 同じ画像URLが登録済み (`tweets-temp-images` にある) |
