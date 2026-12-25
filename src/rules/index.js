// ルールの一覧と、reducer・画面が使う共通の入口
// 各ルールは「○✕が押されたら全員の状態をどう変えるか」を返す純粋な関数を持つ（docs/plan-rules.md）
import freeScore from './freeScore.js';
import freeCircle from './freeCircle.js';
import plusMinus from './plusMinus.js';
import updown from './updown.js';
import mnCross from './mnCross.js';
import tenByTen from './tenByTen.js';
import pass from './pass.js';
import survival from './survival.js';
import zaa from './zaa.js';
import mnRest from './mnRest.js';
import aotenjo from './aotenjo.js';
import tenHits from './tenHits.js';
import pointConvert from './pointConvert.js';
import aql from './aql.js';
import freeze10 from './freeze10.js';
import swedish10 from './swedish10.js';
import pointsAhead from './pointsAhead.js';
import roundTrip from './roundTrip.js';
import {
  PLAY_FIELDS,
  BASE_PLAY_VALUES,
  FINISH_NONE,
  FINISH_WON,
  FINISH_OUT,
  FINISH_VALUES,
  isActive,
  isResting,
} from './helpers.js';

export { PLAY_FIELDS, BASE_PLAY_VALUES, FINISH_NONE, FINISH_WON, FINISH_OUT, FINISH_VALUES, isActive, isResting };

export const RULES = [
  freeScore, freeCircle, plusMinus, updown, mnCross, tenByTen, freeze10, swedish10, pass, survival, zaa,
  mnRest, aotenjo, tenHits, pointConvert, pointsAhead, roundTrip, aql,
];

// 押したボタンの種類。through（スルー）と convert（換算）は問題の数を使うルールだけ
export const ANSWER_RESULTS = ['correct', 'wrong', 'through', 'convert'];

// 履歴に残る種類。board はボード解答の1問分で、applyBoardAnswers() が作る
export const HISTORY_RESULTS = [...ANSWER_RESULTS, 'board'];

export const DEFAULT_RULE_ID = freeScore.id;

const RULES_BY_ID = Object.fromEntries(RULES.map((r) => [r.id, r]));

export function getRule(id) {
  return RULES_BY_ID[id] ?? RULES_BY_ID[DEFAULT_RULE_ID];
}

export function isKnownRuleId(id) {
  return Object.hasOwn(RULES_BY_ID, id);
}

// params をルールの定義どおりにそろえる。足りない・おかしい値は既定値で埋める
export function normalizeParams(id, params) {
  const rule = getRule(id);
  const src = params && typeof params === 'object' ? params : {};
  const out = {};
  for (const def of rule.params) {
    const v = src[def.key];
    if (def.type === 'choice') {
      out[def.key] = def.options.some((o) => o.value === v) ? v : def.default;
    } else {
      out[def.key] = Number.isInteger(v) && v >= (def.min ?? 0) ? v : def.default;
    }
  }
  return out;
}

export function normalizeRule(rule) {
  const id = isKnownRuleId(rule?.id) ? rule.id : DEFAULT_RULE_ID;
  return { id, params: normalizeParams(id, rule?.params) };
}

export function defaultRule(id = DEFAULT_RULE_ID) {
  return normalizeRule({ id, params: {} });
}

// ルールの「最初の値」。切り替え・リセット・途中でのプレイヤー追加に使う
export function initialPlayFields(rule) {
  const def = getRule(rule.id);
  return { ...BASE_PLAY_VALUES, ...(def.initialPlayer?.(rule.params) ?? {}) };
}

// 問題数の上限（0 は無し）。上限のあるルールだけ params.limit を持つ
export function questionLimit(rule) {
  return getRule(rule.id).params.some((d) => d.key === 'limit') ? rule.params.limit : 0;
}

// ○✕の対象を持つ state の欄。チーム戦のルールは枠（slots）、ほかはプレイヤー（players）
export function poolKey(rule) {
  return getRule(rule.id).usesTeams ? 'slots' : 'players';
}

// チーム戦で枠が1つも無いか。この間はスルーも受け付けない（試合が始まった扱いになり、枠を足せなくなるため）
export function hasNoSlots(rule, players) {
  return Boolean(getRule(rule.id).usesTeams) && players.length === 0;
}

// 試合そのものの勝敗が決まったか（チーム戦だけ）。決まったら○✕もスルーも受け付けない
export function isDecided(rule, players) {
  return getRule(rule.id).isDecided?.(players) ?? false;
}

// 上限まで問題が終わったか。終わったら○✕・スルー・換算をすべて受け付けない
export function isOver(rule, questionNo) {
  const limit = questionLimit(rule);
  return limit > 0 && questionNo >= limit;
}

// 押されたボタンをルールに渡し、変えたあとの全員と問題の数を返す。受け付けないときは null
// 勝ち負けの決まった人の○✕・換算と、休み中の人の○✕は受け付けない（ロックは見ない。ボタン側で止める）
// ○とスルーで問題が1つ進む。✕と換算では進まない
export function applyAnswer(rule, players, questionNo, playerId, result) {
  if (!ANSWER_RESULTS.includes(result)) return null;
  const def = getRule(rule.id);
  if (isOver(rule, questionNo) || isDecided(rule, players) || hasNoSlots(rule, players)) return null;
  if (result === 'through') {
    return def.usesQuestions ? { players, questionNo: questionNo + 1 } : null;
  }

  const me = players.find((p) => p.id === playerId);
  if (!me || !isActive(me)) return null;

  let next;
  if (result === 'convert') {
    // 換算は答えるわけではないので、休み中でもできる
    next = def.convert?.(players, playerId, rule.params);
  } else if (!isResting(me, questionNo)) {
    next = def.answer(players, playerId, result, rule.params, { question: questionNo + 1 });
  }
  if (!next) return null;

  return {
    players: numberFinishes(players, next),
    questionNo: result === 'correct' ? questionNo + 1 : questionNo,
  };
}

// 勝ち抜け・失格が決まった人に順番を付ける。同時に決まった人は同じ番号
function numberFinishes(players, next) {
  // 済んだ人を削除しても番号が重ならないよう、人数と付いている最大の番号の大きい方から続ける
  const counts = {};
  for (const f of [FINISH_WON, FINISH_OUT]) {
    const done = players.filter((p) => p.finish === f);
    counts[f] = Math.max(done.length, ...done.map((p) => p.finishOrder ?? 0));
  }
  const beforeById = new Map(players.map((p) => [p.id, p]));
  return next.map((p) => {
    const before = beforeById.get(p.id);
    if (before?.finish === FINISH_NONE && p.finish !== FINISH_NONE) {
      return { ...p, finishOrder: counts[p.finish] + 1 };
    }
    return p;
  });
}

// ボード解答: 全員の○✕を1問分としてまとめて入れる（docs/spec-board-answer.md「1問分のまとめ方」）
// marks は { [playerId]: 'correct' | 'wrong' }。答えられない人の印は無視する。印が無くても問題は1つ進む
// 並び順で結果が変わらないよう、ほかの人にも及ぶルールは answerAll() で○の組・✕の組を1回ずつと数える
export function applyBoardAnswers(rule, players, questionNo, marks) {
  const def = getRule(rule.id);
  if (def.usesTeams || isOver(rule, questionNo)) return null;
  const valid = {};
  for (const p of players) {
    const mark = Object.hasOwn(marks, p.id) ? marks[p.id] : null;
    if ((mark === 'correct' || mark === 'wrong') && isActive(p) && !isResting(p, questionNo)) valid[p.id] = mark;
  }
  const ids = Object.keys(valid);
  const ctx = { question: questionNo + 1 };
  let next = players;
  if (ids.length > 0) {
    next = def.answerAll
      ? def.answerAll(players, valid, rule.params, ctx)
      : ids.reduce((list, id) => def.answer(list, id, valid[id], rule.params, ctx), players);
  }
  return { players: numberFinishes(players, next), questionNo: questionNo + 1 };
}

// 「得点順」の並び: 勝ち抜けた順 → ルールごとの成績 → 失格（後に落ちた人が上）
export function comparePlayers(rule, a, b) {
  const rank = (p) => (p.finish === FINISH_WON ? 0 : p.finish === FINISH_NONE ? 1 : 2);
  const diff = rank(a) - rank(b);
  if (diff !== 0) return diff;
  if (a.finish === FINISH_WON) return a.finishOrder - b.finishOrder;
  if (a.finish === FINISH_OUT) return b.finishOrder - a.finishOrder;
  return getRule(rule.id).compare(a, b, rule.params);
}

// 全員に同じ試合の状態（前半・後半など）。得点板の上に1回だけ出す。無いルールは null
// カードの sub には、人によって違うことだけを書く（全員同じ文は書かない）
export function boardNote(rule, players) {
  return getRule(rule.id).boardNote?.(players, rule.params) ?? null;
}

// 得点板の上に別の段を作って移す人（通過クイズの通過席）。段の無いルールは null
// label は段の名前、note は段の全員に同じこと（カードには書かず段に1回だけ出す）、rest は残りの人の段の名前
export function topZone(rule) {
  const z = getRule(rule.id).topZone;
  if (!z) return null;
  return { label: z.label, note: z.note, rest: z.rest, has: (p) => z.has(p, rule.params) };
}

// questionNo を渡すと、休み中の人に「休み あと○問」の札を足す
export function playerView(rule, player, players, questionNo) {
  const v = getRule(rule.id).view(player, rule.params, players, questionNo);
  const badges = [...(v.badges ?? [])];
  if (questionNo != null && isActive(player) && isResting(player, questionNo)) {
    const left = player.restUntil - (questionNo + 1);
    badges.push({ label: left > 0 ? `休み あと${left}問` : '休み この問題まで', tone: 'ng' });
  }
  return { sub: null, ...v, badges };
}
