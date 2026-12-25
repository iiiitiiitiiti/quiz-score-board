# quiz-score-board

クイズ大会用の得点ボード。React 19 + Vite + Tailwind CSS v4（`@tailwindcss/vite` プラグイン方式、tailwind.config.js は無い）。

## コマンド

- `npm run dev` / `npm run build` / `npm run lint` — **変更後は lint と build を必ず実行**

## アーキテクチャ

- 状態は `src/store/store.js` の外の store（`getState`・`dispatch`・`subscribe`）に置き、App は `useSyncExternalStore` で読む。store は `main.jsx` で1回だけ作る。state は `{ app, buzz }`。`src/store/root.js` の root reducer が `appReducer` と早押しの `buzzReducer` を順に呼ぶ。アプリの全ロジックの中心は `src/store/reducer.js`。コンポーネントは `dispatch(action)` を投げるだけ
- action type は `'領域/動詞'` 形式（例 `answer/record`, `history/undo`）。新機能もこの命名に従う
- クイズのルールは `src/rules/` に1ルール1ファイルの純粋関数で置く（`answer`・`compare`・`view`）。reducer は `applyAnswer()` を呼び、`PLAY_FIELDS` の前後の差分を履歴に積むだけ。ルールを足すときは `src/rules/index.js` の `RULES` に並べ、`tests/rules.test.js` にテストを足す（`npm test`）。設計は `docs/plan-rules.md`
- アプリの状態は変わるたびに `persistence.js` 経由で localStorage（key: `quiz-scoreboard:v1`）へ保存する（store の subscribe）。早押しの状態は sessionStorage（`quiz-scoreboard:buzz-state:v1`）へ別に保存し、アプリの保存には混ぜない

## 落とし穴・暗黙ルール

- **`QUESTION_PLACEHOLDER_INDEX = -1` は sentinel 値**。「CSV インポート済みだが問題を未表示」の状態を表す。`currentIndex` を扱うコードは必ずこのケースを考慮し、`clampIndex()` を通すこと
- **localStorage に新フィールドを足すときは `persistence.js` の sanitize 系関数への追加が必須**。忘れると保存はされるが復元時に消える（読み込みで捨てられる）
- undo/redo は `history` 配列 + `historyIndex` 方式。entry は `answer/record` 1種類で、変わった人ごとの `PLAY_FIELDS` の前後の値（`changes`）と `questionNo` の前後を持つ。**プレイヤーに新しい欄を足してルールで変えるなら、`PLAY_FIELDS` と `persistence.js` の値の検査（`isValidPlayValue`）に足す**。元に戻せる操作を別の type で足すなら、entry の追加・`history/undo`・`history/redo`・`sanitizeHistoryEntry` の4箇所をセットで実装する（プレイヤー追加削除・並べ替え・改名・ロックは undo 対象外という設計判断）
- 古い保存データの `mode` と `score/update`・`circle/record` の履歴は、読み込み時に `rule` と `answer/record` へ読み替える（`persistence.js`）。この読み替えは消さない
- 勝ち抜け・失格（`finish`）が決まった人の○✕は `applyAnswer()` が受け付けない。ロックは reducer では見ず、ボタン側で止める（阻止やサバイバルの減点はロック中の人にも入る）
- 問題の数を使うルールは `usesQuestions: true` を持ち、画面に「第n問」とスルー（`QuestionBar`）が出る。`applyAnswer()` の result は `ANSWER_RESULTS`（correct / wrong / through / convert）。スルーは `playerId: null` で問題を1つ進め、換算（ルールの `convert()`）は問題を進めず休み中でもできる。休み中（`isResting`: `questionNo + 1 <= restUntil`）の○✕と、`params.limit`（問題数の上限）に達したあとの操作は全部受け付けない。ボタンの無効化も同じ条件にそろえる
- チーム戦のルールでチームが1つも無いときは `withStarterTeams()`（`src/store/initialState.js`）が2チームを用意する。ルールを切り替えたときと、保存を読み込んだときに通す
- チーム戦のルール（AQL）は `usesTeams: true` を持ち、○✕の対象が `state.players` ではなく `state.slots`（枠）になる。**○✕・undo・リセットを書くときは `poolKey(state.rule)` を通す**。チームと枠の増減は試合前だけ（`canEditTeams`）。設計は `docs/decisions/004_aql-team-slots.md`
- `playerView()` に `questionNo` を渡すと「休み あと○問」の札が付く。ルールの `view()` にも4番目の引数で渡る（3 points ahead は休み中の人の○を試さない）
- 通過クイズのように得点板の上に別の段を作るルールは `topZone`（段の名前・段の全員に同じ一言・残りの段の名前・段に入る条件）を持つ。ScoreBoard が段ごとに分けて描く。並べ替えの番号は段に関係なく `players` の中の位置で扱う
- **カードの `sub`（点の下の1行）には、人によって違うことだけを書く。** 全員同じ文（「○点で勝ち抜け」など）は書かない（2026-12-10 のユーザーの決定）。全員に同じ試合の状態（round trip の前半・後半）は、ルールの `boardNote()` で得点板の上に1回だけ出す
- `app/clear` は reducer の外（`createBoardStore()` の dispatch）で `clearStorage()` を呼んでいる。reducer に副作用を書かない
- タイトル入力の Enter 確定は `e.nativeEvent.isComposing` チェック済み。**日本語 IME 変換確定の Enter を誤爆させない**ため、テキスト入力の keydown には必ずこのチェックを入れる
- history は保存時に直近500件へ切り詰め（`slice(-500)`）
- `state.rule = { id, params }`。プレイヤーはどのルールでも `PLAY_FIELDS`（score / correct / wrong / finish / finishOrder など）を全部持つ。ルール切り替え（`rule/set`）とスコアリセットは `PLAY_FIELDS`・`questionNo`・履歴をルールの最初の値に戻す
- **変更後は `npm test` も実行する**（`node --test`。tests/ は lint の対象外）
- **重ねて出す画面（ダイアログ）は `src/lib/useDialog.js` を通す**（中へフォーカス・Tab は中だけ・Esc で閉じる・閉じたら元へ戻す）。最初にフォーカスを置くものに `data-autofocus` を付ける。押せるものはキーボードでも押せるようにし（掴んで並べ替えるカードの名前だけは `role="button"` の span）、アイコンだけのボタンは 32px（`p-2` + 16px）以上にする。経緯は `docs/decisions/008_ui-keyboard-targets-feedback.md`
- 「画面をコピー」の画像にはボタン類を写さない。**ボタンや入力欄を足したら、それ自体か外側の枠に `data-share-hide` を付ける**。アイコンだけのボタンは `Tooltip` で包み、`title` は付けない（二重に出る）。逆に画像にだけ出すものは `data-share-only` と `hidden` を付ける（ルール名の札）

## スマホ早押し

- 仕様は `docs/spec-buzzer.md`、技術設計は `docs/design-buzzer.md`、方式の判断は `docs/decisions/005_phone-buzzer-peerjs-star.md`
- 置き場所:
  - 純関数と通信のコード: `src/buzzer/`（logic・eligibility・keys・protocol と sessionBoard・sessionPhone・transportPeer）
  - ボードの部品: `src/components/buzzer/`
  - スマホの画面: `src/phone/`
- `?join=部屋ID` のときは `main.jsx` がスマホの画面だけを読み込む。役割の選択で「司会」を選ぶと司会のリモコンになる（role `host`・1台だけ）。リモコンの操作 `cmd` は boardBoot・epoch・stamp・seen が今と合うときだけ通す
- **○✕を付けられるかは `canJudge()`、スマホで押せるかは `canPress()` にまとめてある（`src/buzzer/eligibility.js`）。** カード・キーボード・司会のリモコン（`sessionBoard.js` の `command`）は `canJudge` を使う。押せる条件を変えるときはここを直す。直したら `tests/buzzer-logic.test.js` の性質テストを通す。換算できるかは `canConvert()`（カードの換算ボタンと司会のリモコン）
- スマホの押す画面と司会のリモコンには、ボードのカードと同じ札と1行を `personState()`（`src/buzzer/logic.js`）で送る。**カードに札を足したら、ルールの `view()` の `badges` か `personState()` に足す**（カードの JSX だけに足すとスマホに出ない）。リモコンの「直前の操作」は `lastAction()`
- 早押しの状態（押した順・答える番・その問題で誤答した人）は `buzzReducer` がアプリの action の前後を見て進める。アプリの state には入れない。新しい action を足したら、押した順を消すか・誤答済みをどうするかを `src/buzzer/logic.js` の遷移と合わせる
- 押す人のスマホの「ボタンの設定」（形・色・画面のどこでも押せる）は `src/phone/buttonLook.js` と `ButtonSettings.jsx`。そのスマホの localStorage（`quiz-scoreboard:phone-look:v1`）だけに置き、ボードへ送らない。**押す入口は1つにする**（どこでも押せるときは画面、切れているときはボタンの pointerdown。両方で受けると1回で2回送る）。`isPrimary` で指を絞らない（持つ指が画面に触れていると、押す指が2本目になって捨てられる）。色の候補を足すときは状態の色（緑・紺・灰・黄）と見分けがつくものにする
- **ボード解答**（全員がスマホで答えを打つ）の状態は `buzz.board`（いつもある。null にならない）、判定は `src/buzzer/boardAnswer.js`。仕様は `docs/spec-board-answer.md`、判断は `docs/decisions/013_board-answer.md` と `014_board-answer-always-open.md`。
  - 受け付け中（`phase: 'open'`）は早押しも○✕もふだんどおり。1人でも開くと採点中（`'shown'`）になり、全員締め切る。採点中に受けない action は `blockedByBoard()` が `rootReducer` で止める。**問題を進める・戻す action を足したらここにも足す**
  - **問題を終える action を足したら `finishBoard()`（`logic.js`）を通す。** 答えをしまって空の置き場に替え、元に戻したときに出し直す。通さないと、早押しの○の押し間違いで集めた答えが戻らなくなる
  - 答えの照合は置き場の番号 `board.no` で行う。`epoch` は押した順のリセットでも進むので使わない
  - **ほかの人の点にも及ぶルールを足すときは `answerAll()` を書く**（○の組・✕の組を1回ずつと数える。`answer()` は1人分の `answerAll()` を呼ぶ）。自分の値しか変えないルールは `answer()` だけでよい
  - 開く前の答えの中身は、送ったスマホ本人と司会にしか送らない
- 音を鳴らすかどうかは `src/buzzer/soundCue.js`（前後の状態を見る純関数）、音そのものは `sound.js`
- 通信は transport・session・logic の3層。session は偽の transport と時計（`tests/fakeNet.js`）で node から試せる（`tests/buzzer-session.test.js`）。PeerJS に触るのは `transportPeer.js` だけ
- 全員を中継（Cloudflare Realtime TURN）経由でつなぐ。入場券は `turn-worker/`（Cloudflare Pages の `qsb-turn`。鍵は Pages の secret）が配り、`src/buzzer/ice.js` が受け取る。取れなければ直接つなぐ。窓口を直したら `cd turn-worker && npx wrangler pages deploy --branch main`。判断は `docs/decisions/006_buzzer-relay-for-everyone.md`
- **子機のつなぎ直しは、シグナリングにつながっているあいだ同じ Peer で呼び直す（`redial()`）。** 毎回 Peer を作り直すと会場の全員がシグナリングへつなぎに行き続け、回線ごと約1時間断られる（429）。本物の PeerJS で多人数の試験をくり返すときも同じ目にあうので、代役を使う。ボードが居ないとき、サーバーの「居ない」の返事は来ないことがある（ほかのスマホが断られた直後）。**返事が無いことを、線が切れた証拠にしない**（`checkSignaling()` で確かめる）。経緯は `docs/decisions/015_redial-on-same-peer.md`
- スマホの画面では `main.jsx` が `html` と `body` の両方に `overscroll-behavior-y: none` を付ける。Android の Chrome は下へなぞるとページを再読み込みし、打ちかけの答えが消える。Chrome 133 は `body` の指定だけを見るので、片方を外さない
- 「1問1人まで」で問題を終えた✕は `buzz.singleWrongs` に覚える。今の `mode` で判定しない（途中で設定を変えてから元に戻すと、答えが違う問題に付く）
- シグナリング（0.peerjs.com）が切れても Peer を destroy しない（データ接続まで閉じるため）。親機は同じ peer ID（`qsb-` + 部屋ID）を使い続ける
- ボードは `.claude/launch.json` の開発サーバーで、ボードのタブと `?join=` のタブを開けば本物の PeerJS で試せる。同じブラウザの2つの子機タブは localStorage の clientId を共有するので、2台目を開く前に `quiz-scoreboard:phone:v1` を消す

## CSV インポート

- パースは papaparse（`src/lib/csv.js`）。問題データは `{ no, question, answer, note }`
- 列名は Figma プラグイン「CSV to B5 Frames」と共通（`No, 問題文, 解答, 英語など, 別解, もう1回, 誤答, 補足`）。必須は「問題文」と「解答」だけ。英語など・別解（○：）・もう1回（△：）・誤答（×：）・補足は `note` の1つの文字列にまとめる。以前の形式（`No, Question, Answer, Note`）も読む。列名を変えるときはプラグイン側（`COLUMN_NAMES`）と揃える。経緯は `docs/decisions/002_csv-columns-shared-with-b5-plugin.md`
- パースの中身は `parseQuestionsText()`（文字列を受ける純粋関数）で、テストは `tests/csv.test.js`
- インポートエラーは `ui/setImportError` で ErrorBanner に表示する（throw しない）
