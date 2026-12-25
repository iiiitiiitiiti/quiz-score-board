# クイズ得点板

クイズ大会・授業・社内イベントなどで使えるリアルタイム得点管理Webアプリです。

**デモ**: https://iiiitiiitiiti.github.io/quiz-score-board/

## 機能

- **プレイヤー管理** — プレイヤーの追加・削除・並び替え（ドラッグ＆ドロップ）
- **ルール切り替え** — 自由得点・自由○×・+1/-1・アップダウン・m○n×・10by10・Freeze10・Swedish10・通過クイズ・アタック風サバイバル・ザー・m○n休・青天井・10hits Combo・ポイント換算・3 points ahead・round trip quiz・AQL（チーム戦）の18種類。勝ち抜け点などの数字も変えられ、勝ち抜け・失格は自動で判定。問題の数を使うルールでは「第n問」とスルー・休み・問題数の上限も扱う
- **チーム戦（AQL）** — 枠の点を掛け合わせて競う。枠の上限・1枠の人数の上限・勝利ポイント・問題数の上限を変えられる
- **スマホ早押し** — 参加者のスマホを早押しボタンにする。QR コードで参加し、ボードに届いた順と秒差を出す。誤答のあとの流れ（次に押した人へ・1問1人まで）・キーボード操作・接続テスト・観戦の画面・司会のリモコンつき。スマホとボードは WebRTC でつなぐ。最初のつなぐ手続きは PeerJS の公開サーバー、押しの通り道は Cloudflare の中継（全員が中継経由で、届く遅れをそろえる）。中継の入場券は `turn-worker/` が配る。仕様は [docs/spec-buzzer.md](docs/spec-buzzer.md)、技術設計は [docs/design-buzzer.md](docs/design-buzzer.md)
- **ボード解答** — 早押しと並んで、全員がスマホで答えを打てる。司会が1人ずつ、または全員まとめて得点板に開く。○✕をまとめて1問分として入れる（個人戦のルールだけ）。仕様は [docs/spec-board-answer.md](docs/spec-board-answer.md)
- **Undo / Redo** — ○✕の取り消し・やり直し（ほかの人の点が一緒に変わった操作もまとめて戻る）
- **問題表示** — CSVファイルから問題・解答・備考を読み込んで表示
- **優勝者発表** — 🏆ボタンで優勝者を選択し、紙吹雪エフェクト付きの全画面演出を表示
- **画面のコピー** — 得点板全体（ボタン類を除く）を画像としてクリップボードにコピー
- **ロック機能** — 特定プレイヤーのスコア変更を禁止
- **スコアリセット** — 全プレイヤーの点数をルールの最初の値に一括リセット
- **全クリア** — すべてのデータを削除
- **データ永続化** — ページをリロードしてもデータが保持される（localStorage）

## CSV フォーマット

以下のヘッダーを持つCSVファイルをインポートできます。

```csv
No,問題文,解答,英語など,別解,もう1回,誤答,補足
1,日本の首都は？,東京,Tokyo,東京都,,京都,都道府県ではなく都
2,1+1は？,2,,,,,
```

| カラム | 必須 | 説明 |
|--------|------|------|
| 問題文 | ✓ | 問題文 |
| 解答 | ✓ | 答え |
| No | | 問題番号。無ければ並び順で振る |
| 英語など | | 備考の1行目に表示 |
| 別解 | | 備考に「○：」を付けて表示 |
| もう1回 | | 備考に「△：」を付けて表示 |
| 誤答 | | 備考に「×：」を付けて表示 |
| 補足 | | 備考の最後に表示 |

- 列名は Figma プラグイン「CSV to B5 Frames」と同じです。問題集用の CSV をそのまま読み込めます。
- 必須でない列は、列ごと無くても空欄でも読み込めます。上にない列（「ページ」など）は読み飛ばします。
- 以前の形式（`No,Question,Answer,Note`）も読み込めます。

## 技術スタック

- [React](https://react.dev/) + [Vite](https://vite.dev/)
- [Tailwind CSS](https://tailwindcss.com/)
- [Lucide React](https://lucide.dev/)
- [PapaParse](https://www.papaparse.com/)
- [canvas-confetti](https://github.com/catdad/canvas-confetti)
- [modern-screenshot](https://github.com/qq15725/modern-screenshot)
- [PeerJS](https://peerjs.com/)（スマホ早押しの直結）
- [node-qrcode](https://github.com/soldair/node-qrcode)（参加用の QR コード）

## ローカルで起動する

```bash
npm install
npm run dev
```

ブラウザで `http://localhost:5173` を開いてください。
