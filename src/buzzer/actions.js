// ボード・キーボード・子機・リモコンで共通に使う小さな道具
import { getRule, isOver, isDecided, hasNoSlots, poolKey } from '../rules/index.js';

// 着順の表記: 1st 2nd 3rd 4th … 11th 12th 13th … 21st
export function ordinal(n) {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  return `${n}${{ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] ?? 'th'}`;
}

export function formatGap(ms) {
  return `+${(ms / 1000).toFixed(3)}秒`;
}

// スルー: 問題の数を使うルールは今のスルー（answer/record）、使わないルールは押した順を消すだけ
export function throughAction(app) {
  if (getRule(app.rule.id).usesQuestions) return { type: 'answer/record', payload: { playerId: null, result: 'through' } };
  return { type: 'buzz/through' };
}

export function canThrough(app) {
  if (!getRule(app.rule.id).usesQuestions) return true;
  const pool = app[poolKey(app.rule)];
  return !(isOver(app.rule, app.questionNo) || isDecided(app.rule, pool) || hasNoSlots(app.rule, pool));
}
