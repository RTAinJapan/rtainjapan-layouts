# Rちゃん (卓の on-air ライト)

A 卓 / B 卓の音がいま配信に乗っているかを、卓に置いた Rちゃん (3D プリントした筐体の中にライト) を光らせて走者・解説に知らせる機能のまとめ。

```
WING ──OSC (読むだけ)──▶ nodecg (deck-on-air.ts)
                           │  replicant: deck-on-air
                           │  HTTP: GET /rchan/deck-on-air/A
                           ▼
                  卓の PC (rchan-relay.ps1) ──USB シリアル──▶ Rちゃん (RP2040 + LED)
```

## 光り方

| 状態    | 意味                                                        | Rちゃん (既定)   |
| ------- | ----------------------------------------------------------- | ---------------- |
| ON      | その卓の音が配信に乗っている                                | 赤で点灯         |
| OFF     | 乗っていない                                                | うっすら白く点灯 |
| UNKNOWN | 判定できない (WING・nodecg・中継のどれかから届いていない等) | 橙で点滅         |
| 真っ暗  | Rちゃんに電源が来ていない                                   | —                |

「本当は配信に乗っているのに消えている」がいちばん危ない (油断した発言が配信に乗る) ので、分からないときは消灯ではなく点滅にしている。OFF をうっすら光らせているのも、電源が入っていない状態と見分けるため。色はファームの先頭で変えられる。

## 判定 (nodecg)

- 見るのは「WING 連携」パネルの「シーン切替」で設定する **A卓 / B卓のストリップ** (`audio-config.sceneFade.strips.deckA` / `deckB`)。シーン切替で上げ下げしている「卓の音をまとめたストリップ」なので、これが上がっていればその卓の音が配信に出ている
- **on = ミュート解除 かつ フェーダーが `mainSendThresholdDb` (「閾値 game」、既定 -60 dB) より上**。ゲーム音の on-air と同じ条件
- OSC で 500ms ごとに `/<ストリップ>/$mute` `$fdr` (DCA を反映した実効値) と `mute` `fdr` を読む。`$` 付きに応答があればそれを使う。DCA は `$` 付きに答えないので `mute` / `fdr` だけを読む
- 2 秒値が届かない、WING の IP やストリップが未設定のときは `unknown`
- WING には書き込まない。イベント購読 (`/*S`) も使わない (理由は [wing.md](./wing.md) の「他のツールとの共存」)
- 判定の様子は「WING 連携」パネルの「Rちゃん (卓の on-air)」の行で見られる

| ファイル                                     | 役割                                                         |
| -------------------------------------------- | ------------------------------------------------------------ |
| `src/extension/lib/deck-on-air.ts`           | 判定 (受け取った値だけで決まる部分)                          |
| `src/extension/deck-on-air.ts`               | WING への問い合わせ、`deck-on-air` replicant の更新、HTTP    |
| `schemas/deck-on-air.json`                   | replicant のスキーマ (`{A, B}`、それぞれ `state` / `reason`) |
| `src/browser/dashboard/views/wing-audio.tsx` | ダッシュボードの「Rちゃん (卓の on-air)」の表示              |
| `tools/rchan/relay/`                         | 卓の PC で動かす中継                                         |
| `tools/rchan/firmware/rchan/rchan.ino`       | Rちゃんのファーム                                            |

### HTTP

| パス                       | 返すもの                                            |
| -------------------------- | --------------------------------------------------- |
| `GET /rchan/deck-on-air`   | `deck-on-air` replicant の値 (JSON)                 |
| `GET /rchan/deck-on-air/A` | `ON` / `OFF` / `UNKNOWN` の 1 行 (text)。`B` も同じ |

ブラウザで開けば、卓の PC から nodecg に届くかを確かめられる。

## 中継 (卓の PC)

`tools/rchan/relay/` をフォルダごと卓の PC (Windows) にコピーする。Windows に最初から入っている PowerShell で動くので、インストールは要らない。

1. `rchan-relay.example.json` をコピーして `rchan-relay.json` にし、`url` (nodecg の URL) と `deck` (`A` / `B`) を書く
2. Rちゃんを USB で繋ぐ
3. `rchan-relay.bat` をダブルクリック。ウィンドウに `Rちゃんに接続: COM5` と出れば繋がっている。ウィンドウは開いたままにする

| 設定 (`rchan-relay.json`) | 引数          | 内容                                                                             |
| ------------------------- | ------------- | -------------------------------------------------------------------------------- |
| `url`                     | `-Url`        | nodecg の URL (例: `http://192.168.1.10:9090`)                                   |
| `deck`                    | `-Deck`       | この PC の卓 (`A` / `B`)                                                         |
| `port`                    | `-Port`       | Rちゃんの COM ポート。空なら RP2040 / XIAO の USB を探して、返事をしたものを使う |
| `intervalMs`              | `-IntervalMs` | nodecg を読む間隔 (既定 500)                                                     |

- 500ms ごとに nodecg を読み、状態を 1 行 (`ON` など) で Rちゃんに送る。nodecg に繋がらないときは `UNKNOWN` を送る
- Rちゃんが抜けたら探し続け、挿し直せば自動で繋がる。中継を閉じると、Rちゃんは 2 秒後に点滅に変わる
- COM ポートを探すとき、ほかの機器 (ゲーム機のアダプタなど) に書き込まないよう、USB の VID が RP2040 (`2E8A`)・Seeed (`2886`)・Adafruit (`239A`) のものだけを開く。見つからないときは `port` を指定する
- `rchan-relay.ps1` は UTF-8 (BOM 付き) で保存している。Windows PowerShell 5.1 は BOM がないと日本語を読み違えるので、編集するときは BOM を消さない
- Windows のスタートアップに `rchan-relay.bat` のショートカットを置けば、PC の起動時に始まる

## Rちゃん (ハードウェアとファーム)

- マイコン: Seeed XIAO RP2040 (基板上にフルカラー LED があり、そのまま試せる) か Raspberry Pi Pico。USB 1 本で電源と通信をまかなう
- LED: 筐体を光らせるには WS2812B (テープ LED など) を数個つなぐ。5V・GND・データ線の 3 本。数個なら USB の電源で足りる
- 筐体: 白か半透明の PLA / PETG で印刷すると光がよく広がる
- ファーム: `tools/rchan/firmware/rchan/rchan.ino` (Arduino)
  - ボード: [Arduino-Pico](https://github.com/earlephilhower/arduino-pico) (ボードマネージャの URL `https://github.com/earlephilhower/arduino-pico/releases/download/global/package_rp2040_index.json`)。XIAO RP2040 なら「Seeed XIAO RP2040」を選ぶ
  - ライブラリ: Adafruit NeoPixel
  - 先頭の設定で LED のピン・数・色を変える。外付けの LED を使うときは `LED_PIN` をつないだピンにし、`LED_POWER_PIN` を `-1` にする

### シリアルの決まり

115200bps (USB なので実際には関係ない)、1 行ずつ (`\n` 区切り)。

| PC → Rちゃん | 意味                                     |
| ------------ | ---------------------------------------- |
| `ON`         | 配信に乗っている                         |
| `OFF`        | 乗っていない                             |
| `UNKNOWN`    | 判定できない                             |
| `?`          | 問い合わせ。Rちゃんは `RCHAN 1` と答える |

Rちゃんは 2 秒なにも届かなければ点滅に変わる。Arduino IDE のシリアルモニタから `ON` と打てば、中継なしで光り方を試せる (2 秒で点滅に戻る)。

## 確かめ方 (実機なし)

疑似 WING ([wing.md](./wing.md) の「疑似サーバー」) で A卓 / B卓のストリップを動かすと、ダッシュボードの「Rちゃん (卓の on-air)」と `GET /rchan/deck-on-air/A` が変わる。

```bash
npx tsx src/extension/debug/fake-wing.ts -e "fdr 37 0"
```

(「シーン切替」の A卓のストリップを `ch/37` にした場合。`mute 37 on` で OFF、疑似 WING を止めると 2 秒後に UNKNOWN)

Rちゃんがなくても、中継は Linux の PowerShell (`pwsh`) と `socat` の仮想シリアルで動かせる。

```bash
socat pty,raw,echo=0,link=/tmp/ttyA pty,raw,echo=0,link=/tmp/ttyB &
# /tmp/ttyB 側で `?` に `RCHAN 1` と答える疑似 Rちゃんを動かす
pwsh -File tools/rchan/relay/rchan-relay.ps1 -Url http://127.0.0.1:9090 -Deck A -Port /tmp/ttyA
```

## 未確認

- 実機の WING で、バス / メインの `$mute` `$fdr` に応答があるか (応答がなくても `mute` / `fdr` で判定する)
- Windows PowerShell 5.1 での中継の動作 (確かめたのは Linux の PowerShell 7.5)、COM ポートの自動検出
- 実物の Rちゃん (RP2040 + LED) での動作 (確かめたのはファームのコンパイルまで)
