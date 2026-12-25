import { PencilLine } from 'lucide-react';
import { boardCounts, commitAction } from '../../buzzer/boardAnswer.js';
import { getRule } from '../../rules/index.js';

const BUTTON = 'px-4 py-2 rounded-xl text-sm font-bold transition-colors active:scale-95';

// ボード解答のあいだ、得点板のすぐ上に出す帯。受け付け中は送った人数、表示中は付けた○✕の数と、次へ進む操作
export default function BoardAnswerBar({ app, buzz, dispatch }) {
  const { phase } = buzz.board;
  const n = boardCounts(app, buzz);
  const { labels } = getRule(app.rule.id);

  const cancel = () => {
    if (Object.keys(buzz.board.answers).length > 0 && !window.confirm('ボード解答をやめますか？ 届いた答えは消え、点数は変わりません。')) return;
    dispatch({ type: 'buzz/boardCancel' });
  };

  return (
    <section data-share-hide aria-label="ボード解答" className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border-2 border-lamp bg-lamp/10 px-4 py-2">
      <p className="flex items-center gap-2 font-bold text-ink">
        <PencilLine size={18} className="text-lamp" />
        ボード解答
      </p>
      <p role="status" className="text-ink tabular-nums">
        {phase === 'open'
          ? <>送った人 <span className="text-xl font-black text-lamp">{n.sent}</span> / {n.total}人</>
          : <>{labels.correct}：{n.correct}人・{labels.wrong}：{n.wrong}人{n.left > 0 ? `・印なし：${n.left}人` : ''}</>}
      </p>
      <div className="ml-auto flex items-center gap-2">
        <button type="button" onClick={cancel} className={`${BUTTON} bg-panel text-ink hover:bg-panel-edge`}>やめる</button>
        {phase === 'shown' && (
          <>
            <button type="button" onClick={() => dispatch({ type: 'buzz/boardReopen' })} className={`${BUTTON} bg-panel text-ink hover:bg-panel-edge`}>受け付けに戻す</button>
            <button type="button" onClick={() => dispatch({ type: 'buzz/boardRestWrong' })} disabled={n.left === 0} className={`${BUTTON} bg-panel text-ink hover:bg-panel-edge disabled:opacity-40`}>残りを全員 {labels.wrong}</button>
          </>
        )}
        {phase === 'open' ? (
          <button type="button" onClick={() => dispatch({ type: 'buzz/boardClose' })} className={`${BUTTON} bg-lamp text-stage hover:bg-lamp/85`}>締め切って表示</button>
        ) : (
          <button type="button" onClick={() => dispatch(commitAction(app, buzz))} className={`${BUTTON} bg-lamp text-stage hover:bg-lamp/85`}>点数に入れて次へ</button>
        )}
      </div>
    </section>
  );
}
