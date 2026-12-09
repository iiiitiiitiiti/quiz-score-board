// ○✕を付けられるか・スマホで押せるかの判定（docs/design-buzzer.md「押せるかの判定」）
// どちらも押せない理由の記号か null を返す純関数。画面の文は reasonText() で作る
import { getRule, poolKey, isActive, isResting, isOver, isDecided, hasNoSlots } from '../rules/index.js';
import { isSlotLocked } from '../rules/aql.js';

// app は { rule, players または slots, questionNo } を持てばよい（カードからは一部だけ渡す）
export function findTarget(app, targetId) {
  return (app[poolKey(app.rule)] ?? []).find((p) => p.id === targetId) ?? null;
}

// 司会が○✕を付けられるか。カード・帯・キーボードで使う
export function canJudge(app, targetId) {
  const pool = app[poolKey(app.rule)] ?? [];
  if (isOver(app.rule, app.questionNo)) return 'over';
  if (isDecided(app.rule, pool)) return 'decided';
  if (hasNoSlots(app.rule, pool)) return 'noSlots';
  const me = pool.find((p) => p.id === targetId);
  if (!me) return 'missing';
  if (me.locked) return 'locked';
  if (!isActive(me)) return 'finished';
  if (isResting(me, app.questionNo)) return 'resting';
  if (getRule(app.rule.id).usesTeams && isSlotLocked(me)) return 'slotLocked';
  return null;
}

// スマホで押せるか。canJudge に「その問題ですでに誤答した」を足す
export function canPress(app, buzz, targetId) {
  const reason = canJudge(app, targetId);
  if (reason) return reason;
  if (buzz.wrongOut.some((w) => w.targetId === targetId)) return 'wrongOut';
  return null;
}

// スマホに出す理由の文
export function reasonText(reason, app, targetId) {
  switch (reason) {
    case 'over': return '問題数の上限に達しました';
    case 'decided': return '試合が終わりました';
    case 'noSlots': return 'まだ始まっていません';
    case 'missing': return '名前を選び直してください';
    case 'locked': return 'ロック中';
    case 'finished': {
      const me = findTarget(app, targetId);
      return me?.finish === 'won' ? '勝ち抜けました' : '失格';
    }
    case 'resting': {
      const me = findTarget(app, targetId);
      const left = (me?.restUntil ?? 0) - (app.questionNo + 1);
      return left > 0 ? `休み あと${left}問` : '休み この問題まで';
    }
    case 'slotLocked': return '解答権なし';
    case 'wrongOut': return '誤答済み';
    default: return '';
  }
}
