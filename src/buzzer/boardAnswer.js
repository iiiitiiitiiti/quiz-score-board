// ボード解答（docs/spec-board-answer.md）の状態と判定。純関数だけを置く
// 状態は早押しのスライスの buzz.board に入れる。null なら使っていない
// {
//   phase: 'open'（受け付け中） | 'shown'（表示中）,
//   answers: { [playerId]: 文字列 }, marks: { [playerId]: 'correct' | 'wrong' },
//   owners: { [playerId]: 答えを送ったスマホの clientId }  … 同じ名前を選んだ別のスマホへ中身を返さないため
//   rev: 印が変わるたびに増える番号 … 古い印を見たままの確定を断るため
// }
import { getRule } from '../rules/index.js';
import { canJudge } from './eligibility.js';

export const ANSWER_MAX = 40;

const MARKS = ['correct', 'wrong'];

// 送られた答えを1行の短い文字列にそろえる。空なら ''
export function cleanAnswer(v) {
  if (typeof v !== 'string') return '';
  return [...v.replace(/[\s\p{Cc}]+/gu, ' ').trim()].slice(0, ANSWER_MAX).join('').trim();
}

// ボード解答のあいだ受け付けない action か。換算は問題を進めないので通す
export function blockedByBoard(buzz, action) {
  if (action.type === 'answer/board') return buzz.board?.phase !== 'shown';
  if (!buzz.board) return false;
  switch (action.type) {
    case 'answer/record': return action.payload.result !== 'convert';
    case 'history/undo':
    case 'history/redo':
    case 'buzz/press':
    case 'buzz/reset':
    case 'buzz/through':
    case 'buzz/setTesting':
      return true;
    default:
      return false;
  }
}

// ルールの上でボード解答を使えるか（チーム戦では使えない）
export function supportsBoard(rule) {
  return !getRule(rule.id).usesTeams;
}

// 始められるか。接続テスト中と、答えられる人が1人もいないときは始めない
export function canStartBoard(app, buzz) {
  return supportsBoard(app.rule) && !buzz.board && !buzz.testing && app.players.some((p) => canJudge(app, p.id) == null);
}

// 確定するときに入れる○✕。印を付けたあとにロックした人などは外す
export function boardMarks(app, buzz) {
  const marks = {};
  for (const p of app.players) {
    const mark = buzz.board?.marks[p.id];
    if (mark && canJudge(app, p.id) == null) marks[p.id] = mark;
  }
  return marks;
}

export function commitAction(app, buzz) {
  return { type: 'answer/board', payload: { marks: boardMarks(app, buzz) } };
}

// 人数のまとめ。total は答えられる人、sent はそのうち送った人
export function boardCounts(app, buzz) {
  const able = app.players.filter((p) => canJudge(app, p.id) == null);
  const marks = Object.values(boardMarks(app, buzz));
  return {
    total: able.length,
    sent: able.filter((p) => buzz.board?.answers[p.id] != null).length,
    correct: marks.filter((m) => m === 'correct').length,
    wrong: marks.filter((m) => m === 'wrong').length,
    left: able.length - marks.length,
  };
}

// 1人分の表示。受け付け中は答えの中身を入れない（締め切る前にほかの人へ見せないため）
export function boardEntry(app, buzz, playerId) {
  const b = buzz.board;
  if (!b) return null;
  const sent = b.answers[playerId] != null;
  if (b.phase === 'open') return { phase: 'open', sent };
  return {
    phase: 'shown', sent, text: b.answers[playerId] ?? null, mark: b.marks[playerId] ?? null, able: canJudge(app, playerId) == null,
  };
}

// いなくなった人の答えと印を外す。変わらなければ同じものを返す
export function pruneBoard(board, ids) {
  const keep = (obj) => Object.fromEntries(Object.entries(obj).filter(([id]) => ids.has(id)));
  if ([...Object.keys(board.answers), ...Object.keys(board.marks)].every((id) => ids.has(id))) return board;
  return { ...board, answers: keep(board.answers), marks: keep(board.marks), owners: keep(board.owners) };
}

// sessionStorage からの読み戻し。形が合わなければ null
export function restoreBoard(saved) {
  if (!saved || typeof saved !== 'object' || !['open', 'shown'].includes(saved.phase)) return null;
  const pick = (obj, ok) => Object.fromEntries(Object.entries(obj && typeof obj === 'object' ? obj : {}).filter(([, v]) => ok(v)));
  return {
    phase: saved.phase,
    answers: pick(saved.answers, (v) => typeof v === 'string' && v !== ''),
    marks: pick(saved.marks, (v) => MARKS.includes(v)),
    owners: pick(saved.owners, (v) => typeof v === 'string'),
    rev: Number.isInteger(saved.rev) ? saved.rev : 0,
  };
}

// buzz/board… の action。epoch を進めると、前の段階で送られた答えと操作が古いものとして捨てられる
export function boardReducer(buzz, action, app) {
  const b = buzz.board;
  const next = (board) => ({ ...buzz, board, epoch: buzz.epoch + 1 });
  switch (action.type) {
    case 'buzz/boardStart':
      if (!canStartBoard(app, buzz)) return buzz;
      return { ...next({ phase: 'open', answers: {}, marks: {}, owners: {}, rev: 0 }), order: [], current: null, baseAt: null };
    case 'buzz/boardAnswer': {
      const { targetId, clientId = '' } = action.payload;
      const text = cleanAnswer(action.payload.text);
      if (b?.phase !== 'open' || !text || canJudge(app, targetId) != null || (b.answers[targetId] === text && b.owners[targetId] === clientId)) return buzz;
      return { ...buzz, board: { ...b, answers: { ...b.answers, [targetId]: text }, owners: { ...b.owners, [targetId]: clientId } } };
    }
    case 'buzz/boardClose':
      return b?.phase === 'open' ? next({ ...b, phase: 'shown' }) : buzz;
    // 間違えて締め切ったときに受け付けへ戻す。答えは残し、印は消す
    case 'buzz/boardReopen':
      return b?.phase === 'shown' ? next({ ...b, phase: 'open', marks: {}, rev: b.rev + 1 }) : buzz;
    // まだ印の無い人を全員✕にする
    case 'buzz/boardRestWrong': {
      if (b?.phase !== 'shown') return buzz;
      const rest = app.players.filter((p) => !b.marks[p.id] && canJudge(app, p.id) == null);
      if (rest.length === 0) return buzz;
      return { ...buzz, board: { ...b, marks: { ...b.marks, ...Object.fromEntries(rest.map((p) => [p.id, 'wrong'])) }, rev: b.rev + 1 } };
    }
    case 'buzz/boardMark': {
      // mark が null なら印を外す
      const { targetId, mark } = action.payload;
      if (b?.phase !== 'shown' || (b.marks[targetId] ?? null) === mark) return buzz;
      if (mark != null && (!MARKS.includes(mark) || canJudge(app, targetId) != null)) return buzz;
      const marks = { ...b.marks };
      if (mark == null) delete marks[targetId];
      else marks[targetId] = mark;
      return { ...buzz, board: { ...b, marks, rev: b.rev + 1 } };
    }
    case 'buzz/boardCancel':
      return b ? next(null) : buzz;
    default:
      return buzz;
  }
}
