// 早押しの状態と遷移（docs/design-buzzer.md「logic」）。純関数だけを置く
// アプリの state（app）とは別のスライスで、root reducer がアプリの前後を見せて進める
import { getRule, poolKey, isActive, playerView, topZone, FINISH_WON, FINISH_OUT } from '../rules/index.js';
import { isSlotLocked } from '../rules/aql.js';
import { canPress } from './eligibility.js';
import { boardReducer, emptyBoard, hasAnswers, pruneBoard, restoreBoard } from './boardAnswer.js';

export const BUZZ_MODES = ['endless', 'single'];

export function randomId(length = 22) {
  const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => chars[b % chars.length]).join('');
}

export function initialBuzz({ boardBoot = randomId(12), mode = 'endless' } = {}) {
  return {
    mode,
    order: [], // [{ targetId, at }] ボードに届いた順
    baseAt: null, // その回の1番の at。1番が外れても秒差の基準に残す
    current: null, // 答える番
    wrongOut: [], // [{ targetId, entryIndex }] その問題で誤答した人と、その✕の履歴の位置
    questionNo: 0,
    boardBoot,
    epoch: 0,
    testing: false,
    board: emptyBoard(), // ボード解答の答えの置き場（src/buzzer/boardAnswer.js）。いつもある
    singleWrongs: [], // 「1問1人まで」で問題を終えた✕の時刻。設定をあとで変えても、その✕で問題が終わったことを忘れない
    boardDone: null, // 直前に終わった問題の答え（finishBoard）。その操作を元に戻したときに出し直す
  };
}

// 押した順を消す。epoch を進め、遅れて届いた押しを古いものとして捨てられるようにする
function clearOrder(buzz) {
  return { ...buzz, order: [], current: null, baseAt: null, epoch: buzz.epoch + 1 };
}

function clearAll(buzz, app) {
  return { ...clearOrder(buzz), wrongOut: [], questionNo: app.questionNo, board: emptyBoard(buzz.board) };
}

// その操作で問題が終わるか。終われば集めた答えも片づく
// 「1問1人まで」の✕は questionNo を進めないので、ここで見分ける。今の設定ではなく、✕を付けたときの設定で決める
function endsQuestion(entry, buzz) {
  return entry != null && (['correct', 'through', 'board'].includes(entry.result)
    || (entry.result === 'wrong' && buzz.singleWrongs.includes(entry.timestamp)));
}

// 問題を終えた操作（app の今の履歴）と一緒に、集めた答えをしまって空の置き場に替える。元に戻すと出し直せる
function finishBoard(buzz, app) {
  const { board, order, baseAt, wrongOut } = buzz;
  const entry = app.history[app.historyIndex];
  const boardDone = hasAnswers(board) || entry.result === 'board' ? { at: entry.timestamp, board, order, baseAt, wrongOut } : null;
  return { ...buzz, boardDone, board: emptyBoard(board) };
}

// 元に戻すと、今の問題に届いている答えが消えるか。消えるなら画面で確かめてから戻す
export function undoDropsAnswers(app, buzz) {
  return hasAnswers(buzz.board) && endsQuestion(app.history[app.historyIndex], buzz);
}

// スルーすると、届いている答えが戻せない形で消えるか（問題の数を使わないルールのスルーは履歴に残らない）
export function throughDropsAnswers(app, buzz) {
  return hasAnswers(buzz.board) && !getRule(app.rule.id).usesQuestions;
}

function sameWrongOut(a, b) {
  return a.length === b.length && a.every((w, i) => w.targetId === b[i].targetId && w.entryIndex === b[i].entryIndex);
}

// アプリが変わったあとの後始末: いない人を外し、履歴と合わない✕を外し、答える番を選び直す
function reconcile(buzz, app) {
  const pool = app[poolKey(app.rule)];
  const ids = new Set(pool.map((p) => p.id));
  let next = buzz;

  if (app.questionNo !== next.questionNo) {
    next = { ...next, wrongOut: [], questionNo: app.questionNo, board: emptyBoard(next.board) };
  }
  const board = pruneBoard(next.board, ids);
  if (board !== next.board) next = { ...next, board };

  // ✕の項目は、その位置の履歴がまだ有効で、同じ人への✕のときだけ残す（undo・削除で外れる）
  const wrongOut = next.wrongOut.filter((w) => {
    if (!ids.has(w.targetId) || w.entryIndex > app.historyIndex) return false;
    const entry = app.history[w.entryIndex];
    return entry?.type === 'answer/record' && entry.result === 'wrong' && entry.playerId === w.targetId;
  });
  if (!sameWrongOut(wrongOut, next.wrongOut)) next = { ...next, wrongOut };

  const order = next.order.filter((o) => ids.has(o.targetId));
  if (order.length !== next.order.length) next = { ...next, order };

  const current = next.current != null && canPress(app, next, next.current) == null
    ? next.current
    : next.order.find((o) => canPress(app, next, o.targetId) == null)?.targetId ?? null;
  if (current !== next.current) next = { ...next, current };
  return next;
}

// prevApp と app はアプリの action の前後。アプリが変わらなかったら prevApp === app
export function buzzReducer(buzz, action, prevApp, app) {
  const changed = prevApp !== app;
  if (action.type.startsWith('buzz/board')) return boardReducer(buzz, action, app);
  switch (action.type) {
    case 'buzz/press': {
      const { targetId, at } = action.payload;
      if (buzz.testing || canPress(app, buzz, targetId) != null) return buzz;
      if (buzz.order.some((o) => o.targetId === targetId)) return buzz;
      return {
        ...buzz,
        order: [...buzz.order, { targetId, at }],
        baseAt: buzz.baseAt ?? at,
        current: buzz.current ?? targetId,
      };
    }
    case 'buzz/reset':
      return clearOrder(buzz);
    case 'buzz/through':
      return clearAll(buzz, app);
    case 'buzz/setMode':
      return BUZZ_MODES.includes(action.payload.mode) && action.payload.mode !== buzz.mode
        ? { ...buzz, mode: action.payload.mode }
        : buzz;
    case 'buzz/setTesting':
      return { ...clearOrder(buzz), testing: Boolean(action.payload.testing) };
    // 入れるときと止めるときは、押した順と誤答済みを消す（止めている間に付いた✕を持ち越さない）
    case 'buzz/enable':
    case 'buzz/disable':
      // しまった答えも捨てる。残すと、止めたあとに元に戻したとき、操作の帯が出ないまま採点中になり○✕が付けられなくなる
      return { ...clearAll(buzz, app), testing: false, boardDone: null };
    default:
      break;
  }

  if (!changed) return buzz;

  switch (action.type) {
    case 'answer/record': {
      const { playerId, result } = action.payload;
      if (result === 'correct' || result === 'through') return reconcile(clearAll(finishBoard(buzz, app), app), app);
      if (result === 'wrong') {
        if (buzz.mode === 'single') {
          const times = new Set(app.history.map((h) => h.timestamp));
          const singleWrongs = [...buzz.singleWrongs.filter((t) => times.has(t)), app.history[app.historyIndex].timestamp];
          return reconcile(clearAll({ ...finishBoard(buzz, app), singleWrongs }, app), app);
        }
        const wrongOut = [...buzz.wrongOut, { targetId: playerId, entryIndex: app.historyIndex }];
        const order = buzz.order.filter((o) => o.targetId !== playerId);
        const current = buzz.current === playerId ? null : buzz.current;
        return reconcile({ ...buzz, wrongOut, order, current, questionNo: app.questionNo }, app);
      }
      return reconcile(buzz, app);
    }
    case 'history/redo': {
      // 進めた entry が✕なら、その人をまた誤答済みにする（同じ問題のとき。問題が変われば reconcile が空にする）
      const entry = app.history[app.historyIndex];
      if (endsQuestion(entry, buzz)) {
        const next = finishBoard(buzz, app);
        // ボード解答の確定は、元に戻したときに押した順も出し直しているので、やり直すときは一緒に消す
        return reconcile(entry.result === 'board' ? clearOrder(next) : next, app);
      }
      if (entry?.result === 'wrong' && app.questionNo === buzz.questionNo
        && !buzz.wrongOut.some((w) => w.entryIndex === app.historyIndex)) {
        return reconcile({ ...buzz, wrongOut: [...buzz.wrongOut, { targetId: entry.playerId, entryIndex: app.historyIndex }] }, app);
      }
      return reconcile(buzz, app);
    }
    case 'answer/board':
      return reconcile(clearAll(finishBoard(buzz, app), app), app);
    case 'history/undo': {
      const undone = prevApp.history[prevApp.historyIndex];
      if (!endsQuestion(undone, buzz)) return reconcile(buzz, app);
      // 前の問題へ戻る。今の問題の答えは片づけ、前の問題の答えが残っていれば出し直す（番号は新しくする）
      const board = emptyBoard(buzz.board);
      const done = buzz.boardDone;
      // しまった答えは1回出し直したら捨てる（続けて元に戻したとき、別の問題に付けないため）。やり直すとまたしまわれる
      if (!done || done.at !== undone.timestamp) return reconcile({ ...buzz, board, boardDone: null }, app);
      const back = { ...buzz, boardDone: null, questionNo: app.questionNo, wrongOut: done.wrongOut, board: { ...done.board, no: board.no } };
      if (done.board.phase === 'open') return reconcile(back, app);
      // 確定を元に戻すと、採点の画面と押した順も戻る
      return reconcile({ ...clearOrder(back), testing: false, order: done.order, baseAt: done.baseAt }, app);
    }
    case 'rule/set':
    case 'scores/reset':
    case 'app/clear':
      return reconcile(clearAll(buzz, app), app);
    default:
      return reconcile(buzz, app);
  }
}

// 早押し状態から、画面に出す押した順を作る。秒差は1番からの ms
export function orderRows(buzz, app) {
  const pool = app[poolKey(app.rule)];
  const byId = new Map(pool.map((p) => [p.id, p]));
  return buzz.order.map((o, i) => ({
    targetId: o.targetId,
    n: i + 1,
    gapMs: buzz.baseAt == null ? 0 : Math.max(0, Math.round(o.at - buzz.baseAt)),
    name: targetName(app, byId.get(o.targetId)),
    current: o.targetId === buzz.current,
  }));
}

export function targetName(app, target) {
  if (!target) return '';
  if (!getRule(app.rule.id).usesTeams) return target.name;
  const team = app.teams.find((t) => t.id === target.teamId);
  return `${target.members.join('・')}${team ? `（${team.name}）` : ''}`;
}

// その人（チーム戦では枠）の今の状態。スマホの押す画面と司会のリモコンは点しか見えなかったので、これを一緒に送る
// 個人戦はボードのカードの札と、点の下の1行と同じもの。チーム戦は枠の勝ち・敗退・解答権なしだけ
// （チームの引き分けと、枠の✕の数は送らない）
export function personState(app, target) {
  if (!target) return { badges: [], sub: null };
  const teams = Boolean(getRule(app.rule.id).usesTeams);
  const v = playerView(app.rule, target, app[poolKey(app.rule)] ?? [], app.questionNo);
  const badges = [];
  if (target.finish === FINISH_WON) badges.push({ label: teams ? '勝ち' : `${target.finishOrder}抜け`, tone: 'lamp' });
  else if (target.finish === FINISH_OUT) badges.push({ label: teams ? '敗退' : '失格', tone: 'ng' });
  if (target.locked) badges.push({ label: 'ロック中', tone: 'dim' });
  // 敗退したチームの枠には付けない（ボードのカードと同じ）
  if (teams && isActive(target) && isSlotLocked(target)) badges.push({ label: '解答権なし', tone: 'ng' });
  // ボードでは上の段（通過席）へ移して見せている人。スマホには段が無いので札にする
  const zone = topZone(app.rule);
  if (zone?.has(target)) badges.push({ label: zone.label, tone: 'lamp' });
  for (const b of v.badges) badges.push({ label: b.label, tone: b.tone ?? 'lamp' });
  return { badges, sub: v.sub ?? null };
}

// 元に戻せる直前の操作（司会のリモコンに「今何が入ったか」を出す）。まだ無ければ null
// result は correct / wrong / through / convert / board（ボード解答）。name はスルーとボード解答と、もう居ない人では空
export function lastAction(app) {
  const entry = app.historyIndex >= 0 ? app.history[app.historyIndex] : null;
  if (!entry) return null;
  if (entry.result === 'through' || entry.result === 'board') return { result: entry.result, name: '' };
  const target = (app[poolKey(app.rule)] ?? []).find((p) => p.id === entry.playerId);
  return { result: entry.result, name: targetName(app, target) };
}

// sessionStorage へ書く形。boardBoot は書かない（読み戻すときに新しく作る）
export function serializeBuzz(buzz) {
  const { order, baseAt, current, wrongOut, questionNo, epoch, testing, board, boardDone, singleWrongs } = buzz;
  return { order, baseAt, current, wrongOut, questionNo, epoch, testing, board, boardDone, singleWrongs };
}

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

const pickOrder = (v) => (Array.isArray(v) ? v.filter((o) => o && typeof o.targetId === 'string' && isNum(o.at)) : []);
const pickWrongOut = (v) => (Array.isArray(v) ? v.filter((w) => w && typeof w.targetId === 'string' && Number.isInteger(w.entryIndex)) : []);

function restoreDone(saved) {
  const board = restoreBoard(saved?.board);
  if (!board || !isNum(saved.at)) return null;
  return { at: saved.at, board, order: pickOrder(saved.order), baseAt: isNum(saved.baseAt) ? saved.baseAt : null, wrongOut: pickWrongOut(saved.wrongOut) };
}

// 読み戻し。形の合わない項目は捨て、アプリと突き合わせる
export function restoreBuzz(saved, app, { boardBoot, mode } = {}) {
  const base = initialBuzz({ boardBoot, mode });
  if (!saved || typeof saved !== 'object') return reconcile({ ...base, questionNo: app.questionNo }, app);
  const order = pickOrder(saved.order);
  const wrongOut = saved.questionNo === app.questionNo ? pickWrongOut(saved.wrongOut) : [];
  return reconcile({
    ...base,
    order,
    baseAt: order.length > 0 && isNum(saved.baseAt) ? saved.baseAt : null,
    current: typeof saved.current === 'string' ? saved.current : null,
    wrongOut,
    questionNo: app.questionNo,
    epoch: Number.isInteger(saved.epoch) ? saved.epoch : 0,
    testing: saved.testing === true,
    board: (saved.questionNo === app.questionNo ? restoreBoard(saved.board) : null) ?? base.board,
    boardDone: restoreDone(saved.boardDone),
    singleWrongs: Array.isArray(saved.singleWrongs) ? saved.singleWrongs.filter(isNum) : [],
  }, app);
}
