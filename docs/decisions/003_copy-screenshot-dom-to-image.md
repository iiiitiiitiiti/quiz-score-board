## 003. 画面のコピーは DOM を画像にして行い、書体は使う分割だけ埋め込む

- 日付: 2026-12-01
- 対象: `src/lib/screenshot.js`・`src/components/Toast.jsx`・`src/App.jsx`

### 決定

「画面をコピー」は、得点板全体（スクロールで隠れた部分も含む）を `modern-screenshot` で PNG にし、クリップボードへ書く。ファイルには保存しない。書体は Google Fonts の CSS を自分で取得し、画面の文字を含む分割だけを埋め込む。共有用の画像にするため、`data-share-hide` を付けた部品を除いた複製を画面外に作って撮る（同日ユーザー指示。はじめはボタンも写していた）。準備バーごと消えるルール名は、画像にだけ出す札（`data-share-only`）で見出しの右に写す（同日ユーザー指示）。結果はトーストで知らせる。トーストは撮る範囲の外に置く。

### 比較した代替案

| 案 | 却下理由 |
|---|---|
| `getDisplayMedia` で画面を撮る | 押すたびに共有先を選ぶ窓が出る。スマホのブラウザで使えない |
| ライブラリ任せで書体を埋め込む | 別オリジンの CSS は読めず、端末の書体になる。`crossorigin` を付けると全分割で数 MB になる |
| `modern-screenshot` の `filter` でボタンを間引く | 高さが元のまま固定され、消した跡の空きが残る |
| 画像ができてから `clipboard.write` を呼ぶ | Safari はクリックから時間が経つと拒む。`ClipboardItem` に Promise のまま渡す |

### 影響範囲

- `index.html` の書体を Google Fonts 以外へ変えたら `FONT_LINK_SELECTOR` も直す
- ボタンや入力欄を足したら、画像に写さないものに `data-share-hide` を付ける
- トースト・モーダルは `boardRef` の外に置く（中に置くと画像に写る）

### 検証

`npm test` と、headless Chromium でクリップボードの PNG を読み戻して画面と見比べた。プレイヤー0人・24人、375px 幅、連打、非対応、コピー拒否、書体が取れない場合を試した。Safari は未検証。
