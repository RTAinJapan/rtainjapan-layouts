# ファンアート登録 API

X / Bluesky の投稿をファンアート・ツイート (`tweets-temp`) に登録するための API。実装は `src/extension/fan-art-api.ts`。

投稿の横の「🎨 登録」ボタンからこの API に登録するブラウザ拡張機能は、別リポジトリ [RTAinJapan/fanart-extension](https://github.com/RTAinJapan/fanart-extension) にある。インストール方法や使い方はそちらの README を参照。

## エンドポイント

NodeCG と同じポートに `/fan-art` としてマウントされる。NodeCG のログイン機能を有効にしていても、この API には認証が掛からない (`/playing-music` と同じ)。他のサイトのページから勝手に叩かれないよう、CORS ヘッダーは返さず、JSON (`Content-Type: application/json`) 以外の送信は受け付けない。

### `GET /fan-art`

登録済みの画像URLの一覧を返す。拡張機能が、投稿ごとに登録済みかどうかを表示するのに使う。

```json
{
	"ok": true,
	"images": ["https://pbs.twimg.com/media/xxxx?format=jpg&name=large"]
}
```

`images` は重複チェックに使っている `tweets-temp-images` の中身そのもので、ダッシュボードから手で登録したものも、表示や削除でツイート一覧から消えたものも含む。URL は登録されたときの形のままなので、同じ画像でもサイズ指定 (`name=large` / `name=orig` など) が違うことがある。

### `POST /fan-art`

```json
{
	"name": "表示名",
	"userId": "screen_name",
	"service": "x",
	"text": "本文",
	"image": "https://pbs.twimg.com/media/xxxx?format=jpg&name=large",
	"queued": false
}
```

| フィールド | 必須 | 内容                                                                                                                         |
| ---------- | ---- | ---------------------------------------------------------------------------------------------------------------------------- |
| `name`     | ○    | ユーザー名 (表示名)                                                                                                          |
| `userId`   | ○    | ユーザーID。先頭の `@` は取り除く                                                                                            |
| `service`  | ○    | `x`、`bluesky`、`other` (それ以外のサービス) のどれか。ダッシュボードには「X(twitter)」「Bluesky」「その他」として登録される |
| `text`     |      | 本文。画像があれば空でもよい                                                                                                 |
| `image`    |      | 画像URL (http/https)。省くと画像なしのツイートとして登録される                                                               |
| `queued`   |      | `true` なら登録と同時にキューに入れる。省略時は `false`                                                                      |

| ステータス | 意味                                                |
| ---------- | --------------------------------------------------- |
| 201        | 登録した                                            |
| 400        | 入力が正しくない。`error` に理由が入る              |
| 409        | 同じ画像URLが登録済み (`tweets-temp-images` にある) |
