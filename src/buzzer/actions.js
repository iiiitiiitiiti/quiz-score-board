// 帯・キーボード・子機の画面で共通に使う小さな道具
import { getRule, isOver, isDecided, hasNoSlots, poolKey } from '../rules/index.js';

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
