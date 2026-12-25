import { SkipForward } from 'lucide-react';
import { getRule, questionLimit, isOver, isDecided, hasNoSlots, boardNote } from '../rules/index.js';

// 得点板のすぐ上の行。問題の数を使うルールでは、今の問題番号と、誰も答えずに次へ進むスルーを帯で出す
// children には得点板ごとの操作（得点順など）を受け、同じ行の右に並べる
// paused はボード解答のあいだ。問題はボード解答の確定で進むので、スルーを止める
// 問題の数を使わないルールでは、全員に同じ試合の状態（前半・後半など。画像にも写す）とその操作だけを出す
export default function QuestionBar({ rule, players, questionNo, dispatch, paused = false, children = null }) {
  if (!getRule(rule.id).usesQuestions) {
    const note = boardNote(rule, players);
    if (!note && !children) return null;
    return (
      <div className="mb-4 flex items-center gap-3">
        {note && <p className="text-lg font-bold text-ink">{note}</p>}
        {children && <div data-share-hide className="ml-auto flex gap-2">{children}</div>}
      </div>
    );
  }

  const limit = questionLimit(rule);
  const over = isOver(rule, questionNo);
  const decided = isDecided(rule, players);
  const stopped = paused || over || decided || hasNoSlots(rule, players);

  const handleThrough = () => {
    if (stopped) return;
    dispatch({ type: 'answer/record', payload: { playerId: null, result: 'through' } });
  };

  return (
    <div className="mb-4 flex items-center justify-between gap-3 bg-panel rounded-2xl border border-panel-edge px-4 py-2">
      <p className="text-lg font-bold text-ink tabular-nums">
        {decided ? (
          <span className="text-lamp">試合終了</span>
        ) : over ? (
          <span className="text-lamp">{limit}問終了</span>
        ) : (
          <>
            第<span className="text-2xl text-lamp mx-0.5">{questionNo + 1}</span>問
            {limit > 0 && <span className="text-sm text-ink-dim ml-1">/ {limit}問</span>}
          </>
        )}
      </p>
      <div data-share-hide className="flex items-center gap-2">
        <button
          type="button"
          onClick={handleThrough}
          disabled={stopped}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-panel-edge/60 hover:bg-panel-edge text-ink text-sm font-semibold transition-colors active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
          title="誰も正解しなかった問題を飛ばして次の問題へ進みます"
        >
          <SkipForward size={15} />
          スルー
        </button>
        {children}
      </div>
    </div>
  );
}
