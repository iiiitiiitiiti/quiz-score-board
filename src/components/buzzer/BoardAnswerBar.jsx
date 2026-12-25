import { PencilLine } from 'lucide-react';
import { boardCounts, commitAction } from '../../buzzer/boardAnswer.js';
import { getRule } from '../../rules/index.js';

const BUTTON = 'px-4 py-2 rounded-xl text-sm font-bold transition-colors active:scale-95';
const SUB_BUTTON = `${BUTTON} bg-panel-edge/60 text-ink hover:bg-panel-edge disabled:opacity-40`;

// ボード解答の採点中（1人以上の答えを開いたあと）に出す帯。付けた○✕の数と、次へ進む操作
// 画面の下端に張り付ける。得点板の上に割り込ませると、1人目を開いた瞬間にカードがずれて、続けて開くときに押し間違える
export default function BoardAnswerBar({ app, buzz, dispatch }) {
  const n = boardCounts(app, buzz);
  const { labels } = getRule(app.rule.id);

  return (
    <section data-share-hide aria-label="ボード解答" className="sticky bottom-4 z-40 mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border-2 border-lamp bg-panel px-4 py-2 shadow-lg">
      <p className="flex items-center gap-2 font-bold text-ink">
        <PencilLine size={18} className="text-lamp" />
        ボード解答
      </p>
      <p role="status" className="text-ink tabular-nums">
        {labels.correct}：{n.correct}人・{labels.wrong}：{n.wrong}人{n.left > 0 ? `・印なし：${n.left}人` : ''}
      </p>
      <div className="ml-auto flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => dispatch({ type: 'buzz/boardReopen' })} className={SUB_BUTTON}>受け付けに戻す</button>
        <button type="button" onClick={() => dispatch({ type: 'buzz/boardOpenAll' })} disabled={n.closed === 0} className={SUB_BUTTON}>残りの答えを開く</button>
        <button type="button" onClick={() => dispatch({ type: 'buzz/boardRestWrong' })} disabled={n.left === 0} className={SUB_BUTTON}>残りを全員 {labels.wrong}</button>
        <button type="button" onClick={() => dispatch(commitAction(app, buzz))} className={`${BUTTON} bg-lamp text-stage hover:bg-lamp/85`}>点数に入れて次へ</button>
      </div>
    </section>
  );
}
