# 技術設計: スマホ早押し

利用者向けの仕様は [spec-buzzer.md](spec-buzzer.md)。この文書はそれをどう作るかを決める。

> 状態（2026-12-10）: 手順1〜6を実装済み（Windows）。node の試験と、開発サーバーの2タブ（本物の PeerJS）で確かめた。手順0（実機の下見）と手順7（実機の確認表）はまだで、ユーザーの実機で行う。

## 結論

- 通信は PeerJS（WebRTC）の星形にする。ボード（親機）だけが早押しの判定を持ち、スマホ（子機）は押した知らせを送って表示を受け取るだけにする
- 早押しの状態はアプリの state と別のスライス（`src/buzzer/logic.js` の純関数）に置き、`appReducer` を包む root reducer の中で「アプリの前後」を見て進める。○✕・スルーは今の `answer/record` をそのまま使う
- 本番で一番多く通る道は最初の接続ではなく「つなぎ直し」なので、通信を transport・session・logic の3層に分け、session を偽の transport で node から試せるようにする。生存確認・Peer ごとの作り直し・clientId 単位の重複除去・遅れた押しの破棄・ボードの二重起動の防止を入れる

## 調べた事実（2026-12-09）

| 事実 | 確かめ方 |
|---|---|
| PeerJS 1.5.5（MIT・最終公開 2025-06）。既定のシグナリングは `0.peerjs.com` | npm パッケージの `dist/bundler.mjs` |
| `0.peerjs.com` は稼働中（WebSocket で `OPEN` が返った） | 内蔵ブラウザから接続 |
| PeerJS の既定 ICE は `stun:stun.l.google.com:19302` と `turn:{eu-0,us-0}.turn.peerjs.com:3478`（共通の認証情報） | 同上 |
| 手元の網では TURN の relay 候補も STUN の srflx 候補も出ず host 候補だけだった。網が UDP を止めている可能性があり、PeerJS の TURN が生きているかは未確定 | 内蔵ブラウザで ICE 候補を集めた |
| `peer.connect()` の既定は `reliable: false`（順序保証なし）・直列化は BinaryPack | `bundler.mjs` 1656・742 行 |
| シグナリングの WebSocket は5秒ごとに ping。使用中の peer ID は `unavailable-id` | 同上 |
| iOS Safari は `navigator.vibrate` 非対応（27.2 まで） | caniuse |
| qrcode 1.5.4（MIT） | npm |
| `applyAnswer()` が null のとき reducer は state をそのまま返す。undo/redo は history 配列の参照を変えない | `src/store/reducer.js` |
| 押せるかの判定は今 `PlayerCard.jsx`・`TeamBoard.jsx`・`applyAnswer()` の3か所にあり、条件が少しずつ違う | 各ファイル |

## 全体の形

```mermaid
flowchart LR
  subgraph PC["ボード（PC のブラウザ）"]
    UI[画面] --> ROOT[root reducer]
    ROOT --> APP[appReducer（今のまま）]
    ROOT --> BUZZ[buzz logic]
    SB[session（親機）] --> ROOT
    SB --- TB[transport]
  end
  subgraph PH["スマホ（同じサイトの ?join=）"]
    PUI[子機の画面] --- SP[session（子機）] --- TP[transport]
  end
  TB <-- データチャネル（直結） --> TP
  TB -. 最初の手続きだけ .- SIG[(0.peerjs.com)]
  TP -. 最初の手続きだけ .- SIG
```

## ファイル構成

| ファイル | 役割 |
|---|---|
| `src/buzzer/logic.js` | 早押しの状態と遷移（純関数）。押した順・答える番・その問題で誤答した人 |
| `src/buzzer/eligibility.js` | `canJudge(app, id)` と `canPress(app, buzz, id)` → 押せない理由か null（純関数） |
| `src/buzzer/keys.js` | キー入力を操作に読み替える純関数（無視する条件を含む） |
| `src/buzzer/protocol.js` | メッセージの型・検査・プロトコル版 |
| `src/buzzer/sessionBoard.js` | 親機の接続管理。hello・press・ack・重複除去・入れ替え・生存確認・定員。時計と transport を引数で受ける |
| `src/buzzer/sessionPhone.js` | 子機の接続管理。つなぎ直し・表示状態の受け取り |
| `src/buzzer/transportPeer.js` | PeerJS だけを触る薄い層 |
| `src/buzzer/storage.js` | 設定・部屋ID・子機の選択・早押し状態の保存 |
| `src/buzzer/sound.js` | 1番・○・✕の音を作る（Web Audio） |
| `src/buzzer/soundCue.js` | 前後の状態から、どの音を鳴らすかを決める純関数 |
| `src/buzzer/boardRuntime.js` | ボードで session・二重起動の鍵・消灯防止・音をモジュールで1つだけ持つ |
| `src/buzzer/actions.js` | パネル・キーボード・子機・リモコンで共通の小さな道具（スルーの action・秒差と順位の書式） |
| `src/store/root.js` | `appReducer` を包む root reducer |
| `src/store/store.js` | React の外の store（`getState`・`dispatch`・`subscribe`） |
| `src/components/buzzer/*` | パネル（QR・司会用 QR・一覧・設定・接続テスト・スルーとリセット）・押した順の札・切り替えの確認・キーボード |
| `src/phone/*` | 子機の画面（参加・押す・観戦） |
| `src/main.jsx` | `?join=` があれば子機の画面だけを動的 import で載せる。`App` は載せない |

## 3層の通信

### transport（`transportPeer.js`）

- 公開する関数は `open()`・`connect(peerId)`・`send(connId, msg)`・`close(connId)`・`destroy()` だけ
- 公開するイベントは `open / connection / data / close / signalingState / error` だけ
- 親機の peer ID は `qsb-` + 部屋ID。部屋ID はランダム22文字で、`localStorage` の `quiz-scoreboard:buzzer:v1` に保存する。子機の peer ID は毎回サーバー任せにする
- データチャネルは `reliable: true`・`serialization: 'json'` を明示する（既定は順序保証なし）
- JSON の直列化は 16,300 バイト以上のメッセージを送らない（PeerJS 1.5.5 の `chunkedMTU`。`MessageToBig` エラーになる）。名簿と観戦の表示は送る前に大きさを測り、15,000 バイトを超えたら `part`・`parts` を付けて分けて送る
- ICE: 中継の入場券（Cloudflare Realtime TURN の短命な資格情報）を `https://qsb-turn.pages.dev/ice` から受け取れたら、それを `iceServers` にして `iceTransportPolicy: 'relay'` で全員を中継経由にする（`src/buzzer/ice.js`・`transportPeer.js`）。受け取れなければ `stun:stun.l.google.com:19302` と `stun:stun.cloudflare.com:3478` で直接つなぐ。判断は `docs/decisions/006_buzzer-relay-for-everyone.md`
- Peer は React の effect の外に置く（モジュールで1つ）。StrictMode の二重実行で同じ ID を作り直さないため
- peerjs と qrcode は動的 import にする。スマホ早押しを入れていないボードでは読み込まない。import が失敗したら「ページを再読み込みしてください」を出す（デプロイでチャンク名が変わった場合）

### session（`sessionBoard.js` / `sessionPhone.js`）

transport と時計（`now()`）と `setTimeout` を引数で受け取る。node の試験では偽物を渡す。

**本人の見分け方**

- 子機は初回に clientId（ランダム）を作って `localStorage` に保存する。本人の見分けは clientId だけで行い、peer ID は見ない
- 親機は clientId ごとに「今有効な接続」（connId）を1つだけ持つ。同じ clientId の `hello` を受けたら、先に有効な connId を新しい接続へ替えてから古い接続を閉じる
- `press`・`select`・`close`・生存確認の切れは、その接続が今も有効なときだけ状態を変える。古い接続の `close` が新しい接続の登録を消さないため。替える前に古い接続から届いて受け付けた press は有効のまま
- 同じ人（binding）を別の clientId が選んだら、前の子機へ `replaced` を送って未選択に戻す
- 人を取り替えるのは子機の画面での明示の `select` だけ。つなぎ直しの `hello` に付いた前の binding がもう別の子機のものなら、取り返さずに未選択で入る

**生存確認とつなぎ直し**

| 誰が | いつ | 何をする |
|---|---|---|
| 子機 | 2秒ごと | `ping` を送る |
| 親機 | 6秒何も届かない | その子機を「切れた」にする。一覧に出す |
| 子機 | 5秒 `pong` が無い | 「ボードから返事がありません」を出す。接続は捨てずに `ping` を続ける |
| 子機 | データ接続が閉じた・`RTCPeerConnection` が `failed` になった・ボードが居ない（`peer-unavailable`）。シグナリングにはつながっている | Peer はそのままで、同じ Peer から呼び直す（`redial()`）。間隔は 1・2・4…最大10秒に、0〜1秒の揺らぎを足す。前に呼んだ時刻からは4秒以上空ける。ボードの応答が届いていれば、道が開くまで15秒待つ。8秒何の返事も無ければ、誰も使っていない ID を呼び、返事があればそのまま呼び直す（`checkSignaling()`）。作り直すとシグナリングへ毎回つなぎに行き、回線ごと断られる（`docs/decisions/015`） |
| 子機 | 上のときにシグナリングも切れている・15秒 `pong` が無い・誰も使っていない ID を呼んでも4秒返事が無い・画面が前に戻って10秒以内に切れた（シグナリングも切れていて、まだ知らされていないことがあるため。1回だけ） | Peer を destroy して作り直し、つなぎ直す（`rebuild()`）。間隔は同じ |
| 子機 | 画面が前に戻った（`visibilitychange`・`pageshow` のどちらでも1回だけ） | 最後の `pong` の時刻を今に置き直してから、すぐ `ping`。届いた `pong` と最新の view で生きているかを確かめる |
| 子機 | 端末の電波が戻った（`online`）か画面が前に戻ったとき、次の番を待っているか、つなぎに行って失敗したまま止まっている | 待たずに1回だけ Peer を作り直す（`rebuildIfStalled()`）。`online` は会場の全員に同時に来るので、0〜1秒ずらし、シグナリングの線が生きていれば何もしない。放っておくと、次の番まで最大10秒、失敗したままなら見張りが切れるまで最大15秒かかる。つなぎに行っている途中なら何もしない。Android は `online` の直後にまだ通信できないことがあるので、`online` から10秒以内の失敗だけは見張りを待たず、2・4・8秒空けて試し直す（多くて4回） |
| 親機 | タイマーの間隔が想定より大きく空いた（スリープ・裏に回った） | 全員の「最後に届いた時刻」を今に置き直してから判定する。一斉に「切れた」と誤判定しないため |
| 親機・子機 | シグナリングが切れた（PeerJS は `network` エラーを出して `disconnect()` する。これはデータ接続を閉じない） | データ接続は残したまま `peer.reconnect()` を間隔を空けて試す。親機は一覧の上に「新しいスマホは入れません」と出す。シグナリングの状態とデータの疎通は別々に扱い、シグナリングが切れただけでは Peer を destroy しない（`destroy()` はデータ接続も閉じる） |
| 親機 | 起動時に `unavailable-id` | 3秒おきに最大90秒まで再試行。「前の接続の片付けを待っています」と出す。ページを閉じるとき（`pagehide`）は `peer.destroy()` で ID を早く放す |

**押した知らせ**

- 子機は `pointerdown` で press を送る（`click` より早い）。主ポインターの主ボタンだけを受け、続いて来る `click` では送らない。中身は `{ seq, boot, boardBoot, epoch }`。`boot` は子機の起動ごとの乱数、`seq` はその中の連番、`boardBoot` と `epoch` は子機が最後に受け取った view のもの
- `epoch` は親機が押した順を消すたび（○・スルー・single の✕・リセット）に1増やす番号。親機は `(boardBoot, epoch)` が今のものと違う press を捨てる。送信待ちに詰まって数秒後に届いた press が次の問題の1番になるのを、これで防ぐ（データチャネルは信頼配送なので、遅れは「失われる」ではなく「後で届く」形で出る）
- `boardBoot` は親機の起動ごとの乱数。ボードを再読み込みしたり止めて入れ直したりすると epoch が同じ数に戻る。そのときも前の起動の press を取り違えないため
- 捨てた press には `{ t: 'stale' }` と最新の view を返す。子機は「問題が切り替わりました。もう一度押してください」を出す。元の press を新しい epoch に付け替えて送り直すことはしない
- 親機は `(clientId, boot, seq)` で重複を捨て、受けたら `ack` を返す
- 同じ接続の上では再送しない（信頼配送の後ろに並ぶだけで意味が無い）。`ack` が1.5秒来なければ子機は「届いたか確かめられません」を出す。つなぎ直したあとも送り直さない。親機の最新の view を受け取り、受け付け済みなら順番を、まだなら押せる状態を出す（同じ問題のまま10秒後に復帰した一打が1番になるのを防ぐ）。切れているあいだの press はためない
- 順番は親機の `data` ハンドラーが press を受け付けた順。受け取った時点で同期して確定する（各子機は別の `RTCPeerConnection` を持つので、1台の再送待ちがほかの台を止めることはない）
- 秒差に使う時刻はハンドラーの入口で取る `performance.timeOrigin + performance.now()`。再読み込みをまたいでも同じ PC の中では比べられる

**親機から子機へ**

- 表示状態は `{ t: 'view', boardBoot, rev, epoch, ... }`。`rev` は親機の起動の中の連番で、子機は同じ `boardBoot` の中でだけ古い rev を捨てる。`boardBoot` が変わったら新しい親機として受け入れる
- epoch が変わったとき（問題の切り替わり・リセット）はすぐ全員へ送る。それ以外の変化は接続ごとに最新の1件だけを残し、`setTimeout(0)` でまとめて送る
- 往復の遅さは子機が `ping`→`pong` で測り、次の `ping` に載せる。ボードの一覧はその値を出す
- 名簿（選べる名前・チーム）は参加画面の子機にだけ送る

### logic（`logic.js`）

```js
buzz = {
  mode: 'endless' | 'single',   // 誤答のあと
  order: [{ targetId, at }],     // ボードに届いた順。at は timeOrigin + performance.now()
  baseAt: number | null,         // その回の1番の at。1番が order から外れても残し、秒差の基準にする
  current: targetId | null,      // 答える番
  wrongOut: [{ targetId, entryIndex }], // その問題で誤答した人と、その✕の履歴の位置
  questionNo,                    // wrongOut を付けたときの問題番号
  boardBoot,                     // 親機の起動ごとの乱数
  epoch,                         // 押した順を消すたびに1増える
  testing: boolean,              // 接続テスト中
}
```

`targetId` は個人戦ならプレイヤーの id、AQL なら枠の id。同じ枠の2台が押したら枠で1件にまとめる。「押した順を消す」は `order`・`current`・`baseAt` を空にして `epoch` を1増やすこと。

| 出来事 | 遷移 |
|---|---|
| press（`canPress` が null・`boardBoot` と epoch が今のもの・テスト中でない） | `order` に無ければ足す。`baseAt` が空なら今の `at` を入れる。`current` が空なら1番にする |
| press（テスト中） | 順番に入れない。session が一覧のその子機を光らせる |
| ○ が受け付けられた | 押した順を消す。`wrongOut` も空にする |
| スルー（問題の数を使うルール） | `answer/record`（through）が受け付けられたら、○と同じ |
| スルー（問題の数を使わないルール） | `applyAnswer()` は through を受け付けないので、別の action `buzz/through` で押した順を消し、`wrongOut` も空にする |
| ✕ が受け付けられた（endless） | その人を `wrongOut` へ `{ targetId, entryIndex: app.historyIndex }` で入れ、`order` からも外す（`baseAt` は残す）。残りのうち `canPress` が null の先頭を `current` に。いなければ `current` を空に |
| ✕ が受け付けられた（single） | 押した順を消す。`wrongOut` も空にする |
| 換算が受け付けられた | 何もしない |
| リセット | 押した順を消す。`wrongOut` は残す |
| undo で戻した entry が ✕ | `entryIndex` がその entry の位置と一致する項目だけを `wrongOut` から外す（誤って付けた✕を取り消せるように。同じ人に✕を2回付けて2回目だけを戻したときは、1回目の項目が残る） |
| redo で進めた entry が ✕（endless・同じ問題） | その entry の人を `wrongOut` に戻す |
| undo / redo で `questionNo` が変わった | `wrongOut` を空にする |
| `player/remove`・枠の削除 | その人を `order`・`wrongOut` から外す。答える番だったら次の人へ。履歴が作り直されるので、残った `wrongOut` の各項目も `entryIndex` の entry がその人の✕のままかを確かめ、違えば外す |
| 答える番の人が `canPress` で押せなくなった（ロックなど） | 次の人を `current` にする |
| `rule/set`・`scores/reset`・`app/clear`・切り替えで「最初に戻す」が受け付けられた（`app !== state.app`） | 押した順を消す。`wrongOut` も空にする。`rule/set` は枠が新しい上限に収まらないと reducer が断るので、断られたときは何もしない |
| 接続テストを入れる・外す | 押した順を消す。`testing` を切り替える |
| 誤答のあとの設定を変える | `mode` だけ変える。押した順はそのまま |
| スマホ早押しを止める | 早押し状態を初期値に戻し、sessionStorage からも消す |

## root reducer（`src/store/root.js`）

```js
function root(state, action) {
  const app = appReducer(state.app, action);
  let buzz = buzzReducer(state.buzz, action, state.app, app);
  return app === state.app && buzz === state.buzz ? state : { app, buzz };
}
```

- 「受け付けられた ○✕・スルー・換算」は `action.type === 'answer/record' && app !== state.app` で判定し、`action.payload.result` で分ける。受け付けられなかった○✕では押した順を消さない
- undo は `history/undo` の action と、戻した entry（`state.app.history[state.app.historyIndex]`）の result と位置を見る。redo は進めた entry（`app.history[app.historyIndex]`）を見る
- 子機からの出来事は `buzz/press`・`buzz/reset`・`buzz/through`・`buzz/setMode`・`buzz/setTesting` などの action にして同じ reducer へ流す
- `saveState()` の effect は `[state.app]` だけに依存させる。押すたびに履歴500件を書き込まないため
- 早押し状態は `sessionStorage`（`quiz-scoreboard:buzz-state:v1`）へ保存し、ボードの再読み込みで押した順を失わないようにする。`at` と `baseAt` は `timeOrigin + performance.now()` なので、再読み込みのあとに押した人の秒差も前の1番を基準に出せる。読み戻した `questionNo` がアプリと違えば `wrongOut` を捨てる。`boardBoot` は読み戻さず新しく作る

### store（`src/store/store.js`）

- `useReducer` をやめ、React の外に小さな store（`getState`・`dispatch`・`subscribe`）を置く。App は `useSyncExternalStore` で読む。`getState` は変化があるまで同じ参照を返し、`subscribe` は解除の関数を返す
- 保存データはボードの入口で1回だけ読む。`?join=` の子機ではボードの store を作らない
- `app/clear` の副作用（`clearStorage()`）は公開する `dispatch` に1か所だけ置く。今のコードは消したあとに保存の effect が初期状態を書き戻している。移したあとも、再読み込み後の点数と履歴が空であることを回帰テストで確かめる
- StrictMode で購読が2回走っても、Peer・タイマー・音が増えないようにする（どれもモジュールで1つ）
- dispatch が同期で終わるので、sessionBoard は dispatch の直後に `getState()` で結果を読める（`addName` が加わったかどうか、view の送信）
- node の試験では、偽の transport と本物の store（root reducer）をつないで「press → 順番 → ○ → view」まで通す

## 押せるかの判定（`canJudge` と `canPress`）

判定を2つに分ける。どちらも押せない理由（文字列）か null を返す純関数。

| 関数 | 条件 | 使う所 |
|---|---|---|
| `canJudge(app, targetId)` | 人がいない・`locked`・`!isActive`・`isResting`・`isOver`・`isDecided`・`hasNoSlots`・（`usesTeams` のときだけ）`isSlotLocked` | カードの○✕・キーボードの O/X・司会のリモコンの○✕ |
| `canPress(app, buzz, targetId)` | `canJudge` に加えて `wrongOut` に入っている | スマホのボタン・答える番の選び直し |

- カードの○✕は `canPress` を使わない。誤答済みの人にも司会は○✕を付け直せる
- `isSlotLocked` は `wrong >= 2` を観戦なので、`usesTeams` で囲まないと個人戦の人を止めてしまう
- 換算ボタンは今の `convertDisabled`（休み中でも換算できる）のまま残し、`canJudge` に置き換えない
- `canJudge` は今の `PlayerCard.jsx`・`TeamBoard.jsx` の無効化と同じ結果になる（足した `isDecided`・`hasNoSlots`・`isResting` は相手側で常に偽）。カードもこれを使う形に置き換える
- 性質テストを2つ置く。全ルールで「`canJudge` が null の人への ✕ と ○ は `applyAnswer()` が null を返さない」。全状態で「今のカードの disabled と `canJudge` が一致する」

## 通信の約束（`protocol.js`）

すべてのメッセージに `v`（プロトコル版）と `t`（種類）を付ける。版が合わなければ親機は `{ t: 'error', code: 'version' }` を返し、子機は「ページを再読み込みしてください」を出す。

| 向き | t | 中身 |
|---|---|---|
| 子機→親機 | `hello` | clientId・role（`player` / `viewer` / `host`）・binding（前に選んだ人。無ければ null）。host は binding を持たない |
| 子機→親機 | `select` | binding（個人戦は playerId、AQL は slotId と名前） |
| 子機→親機 | `addName` | 名前・（AQL なら）teamId |
| 子機→親機 | `press` | seq・boot・boardBoot・epoch |
| 子機→親機 | `cmd` | 司会のリモコンの操作。op（correct / wrong / convert / through / reset / undo / redo）・seq・boot・boardBoot・epoch・stamp・seen（見ていた答える番）・target（○✕を付ける人） |
| 子機→親機 | `ping` | 子機の送った時刻・前回測った往復の遅さ |
| 親機→子機 | `roster` | 選べる人（個人戦）かチームと名前（AQL） |
| 親機→子機 | `view` | boardBoot・rev・epoch・自分の名前と点数と binding と札（badges）と1行（sub）・状態（押せる / 1番 / n番 +ms / 押せない理由 / テスト中） |
| 親機→子機 | `watch` | rev・全員の点数と順位・問題番号・押した順（観戦の子機） |
| 親機→子機 | `remote` | rev・boardBoot・epoch・stamp・答える番の人・押した順・○✕の文字・押せるボタン・問題番号・表示中の問題・直前の操作（last）・換算のあるルールか（hasConvert）・全員の名前と点数と札と1行と○✕や換算を付けられるか（司会の子機） |
| 親機→子機 | `ack` | seq・boot |
| 親機→子機 | `stale` | 捨てた press の seq（あとに最新の `view` が続く） |
| 親機→子機 | `pong` | 受けた時刻をそのまま返す |
| 子機→親機 | `handover` | 司会が交代の頼みに答える。clientId（頼んだ子機）・allow |
| 親機→子機 | `hostGranted` / `hostMoved` | 司会になった・司会を渡して観戦になった |
| 親機→子機 | `replaced` / `kicked` / `error` | 理由（`full`・`otherTab`・`version`・`hostTaken`・`hostDenied`・`unknownBinding`・`nameTaken`・`slotFull` など） |
| 両向き | `part` | 15,000 バイトを超えたメッセージを分けたもの（id・i・n・chunk）。受け手が組み立てる |

- 司会（role `host`）: 参加用の QR の役割の選択で「司会」を選ぶと、hello の role を `host` にする（2026-12-10 に司会用の別 QR と合言葉をやめた）。司会は1台だけ。つながっている司会がほかにいれば、親機は `error`（`hostTaken`）を返して登録しない。子機は役割を未選択に戻し、選び直してもらう。切れたままの司会の記録は、新しい司会が来たときに消す。hello に `ask: true` を付けると、断らずに頼みとして `asks`（connId ごと・頼んだ順）に置き、司会の `remote` の `ask` に先頭の1台を載せる。司会が `handover` で許可したら前の司会を viewer に替えて `hostMoved` を送り、頼んだ子機に `hostGranted` を送ってから host として登録する。断ったら `hostDenied`。頼んだ子機の接続が切れるか名乗り直したら頼みを消す。司会の接続が切れるか外されたら、先に頼んだ子機を司会にする。頼んでいる子機はまだ登録していないが、ping には pong を返す（返さないと15秒でつなぎ直してしまう）
- `cmd` の見張り: 親機は boardBoot・epoch・stamp（履歴が動くたびに増やす番号）と seen（見ていた答える番。誰もいなければ null）が今のものと一致したときだけ通す。○✕は target（付ける人）が無ければ通さず、付けるかは `canJudge` で決める。答える番でない人にも付けられる（全員の一覧から）。seen をスルーやリセットでも見るのは、誰も押していない画面からのスルーが、届く直前の押しを消さないようにするため。子機は返事（ack・stale）を待つあいだ次の cmd を送らない。違えば `stale` と最新の `remote` を返す。historyIndex で見ないのは、✕→元に戻す→やり直し→元に戻すで同じ値に戻り、遅れて届いた✕が通るため（試験で見つけた）。(clientId, boot, seq) で重複を捨て、つなぎ直したあとは送り直さない。undo とスルーは、届いている答えが消えるときに `ok`（司会が確かめた印）が無ければ `stale` にする。押す直前に届いた答えが、確認なしで消えないようにするため
- 同じ clientId の古い接続が残っているときは、古い方に `kicked`（`otherTab`）を送って閉じる。同じスマホで参加ページを2つ開くと、互いを追い出してつなぎ直し続けるため
- 札と1行は `personState()`（`logic.js`）が作る。ボードのカードと同じ `playerView()` の結果に、勝ち抜け・失格・ロック中・解答権なし・上の段の名前（通過席）を札として足す。直前の操作は `lastAction()` が履歴の今の位置から作る。`cmd` の convert は target が要り、付けるかは `canConvert`（`eligibility.js`）で決める。カードの換算ボタンも同じ関数を使う
- `view` の binding は、子機が「一覧に無い」から加わったときに自分の binding を知るために使う（実装時に足した）。`select` の binding が null なら選び直し（未選択に戻す）
- 親機は形の合わないメッセージを捨てる。名前は前後の空白を除いて30字まで。今の30字の制限は入力欄（`maxLength`）にしか無いので、親機で切る
- `addName` の結果は reducer を通したあとの state で判定し、加わらなかったら理由を返す。今の reducer は重複や満員を黙って捨てる。AQL の `member/add` は同じ枠の同名を断らず、満員でも state の参照が変わる。なので成否は「対象の枠の members に目的の名前が1つ増えたか」で見る
- 定員は押す人15台・観戦10台。超えたら `full`

## 人との結びつけ（binding）

- 個人戦: `{ kind: 'player', playerId }`
- AQL: `{ kind: 'member', slotId, name }`。`members` は名前の配列で id が無いので名前で結ぶ。改名・削除で見つからなくなったら子機に選び直してもらう
- ルールを個人戦と AQL のあいだで切り替えたら、合わない binding の子機は選び直しになる
- 親機は binding を `sessionBoard` の中だけに持つ（保存しない）。子機が `hello` で前の binding を出し直す

## ボードの画面と操作

| 項目 | 作り |
|---|---|
| 切り替え | ツールバーの「スマホ早押し」→ 確認（引き継ぐ / 点数を最初に戻す / やめる）。「最初に戻す」は今の `scores/reset` を dispatch する。止めるときは transport を destroy して部品を外す |
| 音 | 「スマホ早押し」を押した操作で `AudioContext` を起こす。再読み込み直後で `suspended` ならパネルの見出しに「音を有効にする」を出す |
| 画面の消灯 | ボードにも Wake Lock を入れる（非対応なら何もしない） |
| 二重起動 | `navigator.locks.request('qsb-board-' + 部屋ID, { ifAvailable: true })` が取れなければ「別のタブでスマホ早押しが動いています」を出して始めない |
| キーボード | `e.code`（KeyO / KeyX / KeyS / KeyR）で見る。`e.repeat`・Ctrl / Alt / Meta つき・入力欄の中・モーダル表示中は無視する。O/X は `canJudge` を通す。判定は `keys.js` の純関数 |
| 接続テスト | テスト中の press は順番に入れず、一覧のその子機を光らせる。一覧には往復の遅さを出す。`RTCPeerConnection.getStats()` の候補種別（host / srflx / relay）は、その子機の詳細を開いたときだけ出す。「つなぐ手続きのサービスに届いていない」と「直結を確認できません」を分けて出し、司会がテザリングへ切り替えるかを決められるようにする |

- パネル・押した順の札・ボタンには `data-share-hide` を付ける（画面コピーに写さない）

## 子機の画面

- `main.jsx` で `?join=部屋ID` を見て、子機の画面だけを動的 import で載せる。`loadState` / `saveState` は走らせない
- 選んだ人・役割・clientId は部屋ID ごとに `localStorage` の `quiz-scoreboard:phone:v1` へ保存する
- ボタンは `pointerdown` で反応させる。押した直後は `navigator.vibrate?.(30)`。非対応なら画面の色を変える
- Wake Lock で画面を消さない。画面が前に戻ったら取り直す
- 名前の入力欄の Enter は `e.nativeEvent.isComposing` を見る（今の決まり）

## 保存するもの

| キー | 置き場 | 中身 |
|---|---|---|
| `quiz-scoreboard:v1` | localStorage | 今のまま。早押しの項目は足さない |
| `quiz-scoreboard:buzzer:v1` | localStorage | 入れているか・部屋ID・誤答のあと・音・パネルを開いているか（`panelOpen`） |
| `quiz-scoreboard:buzz-state:v1` | sessionStorage | 早押しの状態（押した順・答える番・誤答した人・問題番号） |
| `quiz-scoreboard:phone:v1` | localStorage（子機） | 部屋IDごとの clientId・役割・binding |

`app/clear` はアプリの保存だけを消す。スマホ早押しの設定と部屋ID は残し、子機には選び直してもらう。

## 失敗の型と動き

| 起きること | 動き |
|---|---|
| `0.peerjs.com` に届かない・回数の上限で断られた（429。回線ごとに約1時間） | 今つながっている子機はそのまま動く（シグナリングが切れても Peer を destroy しない）。新しい子機と、データ接続まで切れた子機は入れない。ボードに理由を出し、間隔を空けて再試行。スマホには回線の切り替えを案内する（上限は回線ごとなので、モバイル回線なら入れる） |
| 子機が直結できない（会場の Wi-Fi が端末間通信を止めている・mDNS が通らないなど） | 子機は「つながりません」、ボードは「直結を確認できません」と出す。原因は断定しない（失敗時は選ばれた候補の組が無いことがある）。接続テストの詳細に候補種別を出す。テザリングへ切り替えてもらう |
| スマホの画面が消えた・アプリを切り替えた | 前に戻ったら自動でつなぎ直す（待っている最中なら Peer ごと作り直す）。選んだ人は覚えている |
| ボードを再読み込みした | 同じ部屋ID で入り直す。押した順は sessionStorage から戻す。子機は自動でつなぎ直す |
| ボードの PC がスリープした | 復帰後に生存確認の時刻を置き直す。`unavailable-id` なら再試行 |
| 同じ部屋のボードを2つ開いた | 後から開いた方は始めない |
| 送信待ちに詰まって遅れて届いた press | `boardBoot` か epoch が古ければ捨て、子機に押し直しを促す |
| 古い接続の `close` や press が新しい接続のあとに届いた | 有効な接続からのものでなければ無視する |
| 名簿や観戦の表示が 16,300 バイトを超える | 分けて送る |
| デプロイで古いチャンクが消えた | 動的 import の失敗を捕まえて再読み込みを促す。大会中はデプロイしない |
| 親機と子機の版が違う | `version` エラーで再読み込みを促す |

## 案の比較

| 案 | 却下理由 |
|---|---|
| Trystero（Nostr の公開リレー5つ） | 部屋は既定で全員が全員とつながる網形。25台で星形にならない。8台以上の多段中継は experimental |
| シグナリングの予備に2つ目の経路を持つ | 試験の面が倍になる。より起きやすい「直結できない」には効かない |
| 早押し状態を `appReducer` の state に入れる | 押すたびに履歴500件ごと localStorage へ書く。sanitize・差分の履歴・`app/clear` に巻き込まれる |
| dispatch ラッパーで `answer/record` の action だけを見る | 受け付けられなかった○✕でも押した順を消してしまう。続けて押すと古い state を見る |
| スマホの時計で押した瞬間を比べる | 仕様で「ボードに届いた順」と決めた |
| 開発時だけの BroadcastChannel 版の transport | 接続の方式が1つ増える。状態の遷移は node の偽 transport で、画面は本物の PeerJS で試せば足りる |
| つなぎ直したあとに押しを送り直す | 同じ問題のまま10秒後に復帰した一打が、その時点の1番になりうる。最新の view を見て押し直してもらう方が、参加者にも司会にも説明できる |
| pong が5秒無ければすぐ Peer を作り直す | ボードの PC が少し止まっただけで、全員が生きている接続を捨てる。シグナリングが落ちていると誰も戻れない |

## やらないこと

- 遅延ハンデ・押す人のスマホに問題文を出すこと
- 自前のシグナリングサーバー

## 実装の順番と確かめ方

| 順 | 中身 | 確かめ方 |
|---|---|---|
| 0 | 直結の下見（PeerJS だけの50行ほどの試しページ。本体には入れない） | iPhone・Android と PC を会場に近い Wi-Fi とテザリングでつなぎ、候補種別と往復の遅さを記録する。最初の合格条件は「2台が押せている状態でシグナリングだけを止めても、その2台で押し続けられる」こと。`unavailable-id` が続く時間も、正常に閉じたときと強制終了したときで別々に測る。直結できなければ TURN の扱いを決め直してから先へ進む |
| 1 | `canJudge`・`canPress` を作り、カードの無効化を `canJudge` に置き換える | 全ルールの性質テスト2つ。既存の78件が通る |
| 2 | `logic.js`・root reducer・store | 遷移表をそのままテストにする（`tests/buzzer-logic.test.js`）。sessionStorage の読み戻し（`at` の差・`questionNo` の不一致）と `keys.js` の無視条件もテストにする |
| 3 | `protocol.js`・`sessionBoard.js`・`sessionPhone.js` | 遅延・欠落・重複・順序入れ替え・切断を仕込める偽 transport と本物の store で、親機1＋子機N を「press → 順番 → ○ → view」まで回す（`tests/buzzer-session.test.js`）。偽の時計でタイマーの空きも試す。新旧の交差（古い press と古い close が新しい hello のあとに届く・次の問題の view が遅れる・ボードの再読み込み・満員のときの同じ子機の復帰）で、誤った1番・二重登録・新しい接続の削除が0件 |
| 4 | `transportPeer.js`・QR・子機の画面・ボードの帯とパネル | 開発サーバーの2タブ（ボードと子機）を本物の PeerJS でつなぎ、内蔵ブラウザで操作する |
| 5 | 再読み込みと採点の訂正 | A が1番・B が2番でボードを再読み込みし、そのあと C が押す（C の秒差が A 基準で出る）。同じ人に✕を付けて undo・redo（押した順を保ったまま誤答済みだけが戻る）。子機のタブをつないだままボードを再読み込みして、自動で戻るかを見る。lint・test・build |
| 6 | ヘルプ・README・CLAUDE.md | 目視 |
| 7 | 実機 | iPhone と Android を会場に近い Wi-Fi で。下の確認表 |

**実機の確認表（ユーザーにお願いする）**

実機は Pages（https）に出してから試す。`http://192.168.…` の開発サーバーは安全でない扱いになり、`crypto.randomUUID`・Wake Lock・`navigator.locks` が使えない（未確認だが仕様上そうなる）。

- iPhone と Android で参加・押す・1番の表示
- スマホの画面を消して戻す・別アプリから戻す
- ボードの再読み込み・PC のスリープ復帰
- 会場の Wi-Fi・テザリングでの接続テスト（候補種別を記録）
- 15台に近い数での押し比べ（集められる範囲で）。テザリングは当日使う機種に必要な台数が入るかも確かめる
- 消灯から戻った最初のタップが届くか
- 外のサービスだけを止めた状態（接続済みの2台で押し続け、3台目の参加だけが失敗する）

## 要確認

1. **TURN を入れるか。** 2026-12-10 に決着。全員を Cloudflare の中継経由にした（決定記録 006）。PeerJS 既定の無料 TURN は届かなかった
2. **`unavailable-id` が続く時間。** PeerJS のサーバーが古い ID を放すまでの時間は未確認（60秒前後という記憶だけ）。手順0で測る
3. **macOS の Chrome でのローカルネットワーク許可。** ボードが Mac のとき許可が要るかは未確認。手順7で確かめる

## プランレビュー

| 回 | レビュアー | 主な指摘 | 反映 |
|---|---|---|---|
| 1 | Fable（fable-advisor）・方針の壁打ち | dispatch ラッパーは受け付けられなかった○✕でも押した順を消す。通信を3層に分ける。シグナリングの予備は見合わない。つなぎ直しが本番の主な道。StrictMode・動的 import・PeerJS の既定値・音・ボードの消灯 | すべて反映。PeerJS の既定値（`reliable: false`・BinaryPack）はパッケージで確かめた |
| 2 | Fable（fable-advisor）・全文 | age での破棄は効かない。✕の undo が wrongOut に残る。換算が表に無い。session が reducer の結果を読めない。子機の復帰で2つの規則がぶつかる。`isSlotLocked` を個人戦で見てしまう。実機の下見が最後にある | すべて反映（epoch・canJudge と canPress・外の store・手順0） |
| 3 | Codex（gpt-6.2-astra） | 古い接続の close が新しい接続を消す。epoch は再起動で戻る。シグナリング断で子機が生きた接続を捨てる。つなぎ直し後の自動再送は誤判定のもと。秒差の基準が再読み込みで失われる。✕の redo と2回目の✕の undo。`rule/set` は断られることがある。JSON は 16,300 バイトまで。AQL の `member/add` は満員でも参照が変わる | すべて反映。PeerJS の切断の挙動（`disconnect()` はデータ接続を閉じない）・16,300 バイトの上限・`rule/set` と `member/add` の挙動は、パッケージとコードで確かめた |

見送った指摘

- Codex の「開発時だけの BroadcastChannel 版を外す」は採った。Fable は入れる案だったが、接続の方式を1つ減らす方を優先した。画面の確認は本物の PeerJS に頼るので、手順4は `0.peerjs.com` が動いていることが前提になる
- Codex の「接続テストの候補種別の表示は後回し」は一部だけ採った。一覧には出さず、接続テストの詳細にだけ出す
