// ボード解答（docs/spec-board-answer.md）の状態と判定。純関数だけを置く
// 状態は早押しのスライスの buzz.board に入れる。スマホ早押しを入れているあいだは、早押しと並んでいつでも答えを受ける
// {
//   no: 答えの置き場の番号。問題が替わるたびに必ず増やす … 前の問題へ送られた答えを断るため
//   phase: 'open'（受け付け中） | 'shown'（1人以上を開いて採点中）,
//   answers: { [playerId]: 文字列 }, opened: { [playerId]: true }, marks: { [playerId]: 'correct' | 'wrong' },
//   owners: { [playerId]: 答えを送ったスマホの clientId }  … 同じ名前を選んだ別のスマホへ中身を返さないため
//   rev: 印が変わるたびに増える番号 … 古い印を見たままの確定を断るため
// }
import { getRule } from '../rules/index.js';
import { canPress } from './eligibility.js';

export const ANSWER_MAX = 40;

const MARKS = ['correct', 'wrong'];

// 送られた答えを1行の短い文字列にそろえる。空なら ''
export function cleanAnswer(v) {
  if (typeof v !== 'string') return '';
  return [...v.replace(/[\s\p{Cc}]+/gu, ' ').trim()].slice(0, ANSWER_MAX).join('').trim();
}

// 空の置き場。prev を渡すと次の番号にする
// 最初の番号は時刻にする。1から数えると、得点板を別のタブで開き直したあとに番号が重なり、スマホに前の書きかけが出る
export function emptyBoard(prev = null) {
  return { no: prev ? prev.no + 1 : Date.now(), phase: 'open', answers: {}, opened: {}, marks: {}, owners: {}, rev: 0 };
}

export function hasAnswers(board) {
  return Object.keys(board.answers).length > 0;
}

// 採点中に受け付けない action か。受け付け中は何も止めない。換算は問題を進めないので通す
export function blockedByBoard(buzz, action) {
  const scoring = buzz.board.phase === 'shown';
  switch (action.type) {
    case 'answer/board': return !scoring;
    case 'answer/record': return scoring && action.payload.result !== 'convert';
    case 'history/undo':
    case 'history/redo':
    case 'buzz/press':
    case 'buzz/reset':
    case 'buzz/through':
    case 'buzz/setTesting':
      return scoring;
    default:
      return false;
  }
}

// ルールの上でボード解答を使えるか（チーム戦では使えない）
export function supportsBoard(rule) {
  return !getRule(rule.id).usesTeams;
}

// 答えを送れるか・印を付けられるか。その問題を早押しで誤答した人は、もう✕が入っているので外す
function canAnswer(app, buzz, playerId) {
  return supportsBoard(app.rule) && !buzz.testing && canPress(app, buzz, playerId) == null;
}

// 印を付けられるのは、開いた人と、答えを送っていない人（スマホの無い人にも付けられるように）
function canMark(app, buzz, playerId) {
  const b = buzz.board;
  return b.phase === 'shown' && canAnswer(app, buzz, playerId) && (b.opened[playerId] === true || b.answers[playerId] == null);
}

// 得点板で開けるか。送ったあとに答えられなくなった人（ロック・誤答など）の答えも、見せるだけならできる
export function canOpen(app, buzz, playerId) {
  const b = buzz.board;
  return supportsBoard(app.rule) && !buzz.testing && b.answers[playerId] != null && !b.opened[playerId];
}

// 確定するときに入れる○✕。印を付けたあとにロックした人などは外す
export function boardMarks(app, buzz) {
  const marks = {};
  for (const p of app.players) {
    const mark = buzz.board.marks[p.id];
    if (mark && canAnswer(app, buzz, p.id)) marks[p.id] = mark;
  }
  return marks;
}

export function commitAction(app, buzz) {
  return { type: 'answer/board', payload: { marks: boardMarks(app, buzz) } };
}

// 人数のまとめ。total は答えられる人か送った人、sent は送った人、closed はまだ開いていない答え、left は印の無い答えられる人
export function boardCounts(app, buzz) {
  const b = buzz.board;
  const able = app.players.filter((p) => canAnswer(app, buzz, p.id));
  const marks = Object.values(boardMarks(app, buzz));
  return {
    total: app.players.filter((p) => b.answers[p.id] != null || canAnswer(app, buzz, p.id)).length,
    sent: app.players.filter((p) => b.answers[p.id] != null).length,
    closed: app.players.filter((p) => canOpen(app, buzz, p.id)).length,
    correct: marks.filter((m) => m === 'correct').length,
    wrong: marks.filter((m) => m === 'wrong').length,
    left: able.length - marks.length,
  };
}

// 1人分の表示。text は開いた人の分だけ入れる。司会のリモコンに送るときだけ peek で開く前の中身も入れる
export function boardEntry(app, buzz, playerId, { peek = false } = {}) {
  const b = buzz.board;
  const opened = b.opened[playerId] === true;
  return {
    phase: b.phase,
    sent: b.answers[playerId] != null,
    opened,
    text: opened || peek ? b.answers[playerId] ?? null : null,
    mark: b.marks[playerId] ?? null,
    canOpen: canOpen(app, buzz, playerId),
    canMark: canMark(app, buzz, playerId),
  };
}

// いなくなった人の答えと印を外す。変わらなければ同じものを返す
export function pruneBoard(board, ids) {
  const maps = ['answers', 'opened', 'marks', 'owners'];
  if (maps.every((k) => Object.keys(board[k]).every((id) => ids.has(id)))) return board;
  const keep = (obj) => Object.fromEntries(Object.entries(obj).filter(([id]) => ids.has(id)));
  return { ...board, ...Object.fromEntries(maps.map((k) => [k, keep(board[k])])) };
}

// sessionStorage からの読み戻し。形が合わなければ null
export function restoreBoard(saved) {
  if (!saved || typeof saved !== 'object' || !['open', 'shown'].includes(saved.phase)) return null;
  const pick = (obj, ok) => Object.fromEntries(Object.entries(obj && typeof obj === 'object' ? obj : {}).filter(([, v]) => ok(v)));
  return {
    no: Number.isInteger(saved.no) && saved.no > 0 ? saved.no : 1,
    phase: saved.phase,
    answers: pick(saved.answers, (v) => typeof v === 'string' && v !== ''),
    opened: pick(saved.opened, (v) => v === true),
    marks: pick(saved.marks, (v) => MARKS.includes(v)),
    owners: pick(saved.owners, (v) => typeof v === 'string'),
    rev: Number.isInteger(saved.rev) ? saved.rev : 0,
  };
}

// buzz/board… の action
export function boardReducer(buzz, action, app) {
  const b = buzz.board;
  // ids の人の答えを開く。1人目を開いたときに全員を締め切り、epoch を進めて送信中だった押しを捨てる
  const open = (ids) => {
    if (ids.length === 0) return buzz;
    const board = { ...b, phase: 'shown', opened: { ...b.opened, ...Object.fromEntries(ids.map((id) => [id, true])) } };
    return { ...buzz, board, epoch: b.phase === 'open' ? buzz.epoch + 1 : buzz.epoch };
  };
  switch (action.type) {
    case 'buzz/boardAnswer': {
      const { targetId, clientId = '' } = action.payload;
      const text = cleanAnswer(action.payload.text);
      if (b.phase !== 'open' || !text || !canAnswer(app, buzz, targetId) || (b.answers[targetId] === text && b.owners[targetId] === clientId)) return buzz;
      return { ...buzz, board: { ...b, answers: { ...b.answers, [targetId]: text }, owners: { ...b.owners, [targetId]: clientId } } };
    }
    case 'buzz/boardOpen':
      return open([action.payload.targetId].filter((id) => canOpen(app, buzz, id)));
    case 'buzz/boardOpenAll':
      return open(app.players.map((p) => p.id).filter((id) => canOpen(app, buzz, id)));
    // 間違えて開いたときに、全員の答えを伏せて受け付けへ戻す。答えは残し、印は消す
    case 'buzz/boardReopen':
      return b.phase === 'shown'
        ? { ...buzz, board: { ...b, phase: 'open', opened: {}, marks: {}, rev: b.rev + 1 }, epoch: buzz.epoch + 1 }
        : buzz;
    // まだ印の無い人を全員✕にする。開いていない人は一緒に開く
    case 'buzz/boardRestWrong': {
      if (b.phase !== 'shown') return buzz;
      const rest = app.players.map((p) => p.id).filter((id) => !b.marks[id] && canAnswer(app, buzz, id));
      if (rest.length === 0) return buzz;
      const next = open(rest.filter((id) => canOpen(app, buzz, id))).board;
      return { ...buzz, board: { ...next, marks: { ...b.marks, ...Object.fromEntries(rest.map((id) => [id, 'wrong'])) }, rev: b.rev + 1 } };
    }
    case 'buzz/boardMark': {
      // mark が null なら印を外す
      const { targetId, mark } = action.payload;
      if (b.phase !== 'shown' || (b.marks[targetId] ?? null) === mark) return buzz;
      if (mark != null && (!MARKS.includes(mark) || !canMark(app, buzz, targetId))) return buzz;
      const marks = { ...b.marks };
      if (mark == null) delete marks[targetId];
      else marks[targetId] = mark;
      return { ...buzz, board: { ...b, marks, rev: b.rev + 1 } };
    }
    default:
      return buzz;
  }
}
