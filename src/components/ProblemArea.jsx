import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import Tooltip from './Tooltip.jsx';
import { isQuestionPlaceholder } from '../store/initialState.js';

const LABEL = 'text-xs font-semibold text-ink-dim mb-1';

export default function ProblemArea({ questions, currentIndex, dispatch }) {
  if (questions.length === 0) return null;

  const isPlaceholder = isQuestionPlaceholder(currentIndex);
  const q = isPlaceholder ? null : questions[currentIndex];
  const isFirst = isPlaceholder;
  const isLast = currentIndex === questions.length - 1;

  const displayNo = isPlaceholder ? '0' : q.no;
  const displayQuestion = isPlaceholder ? 'ここに問題文を表示' : q.question;
  const displayAnswer = isPlaceholder ? 'ここに解答を表示' : q.answer;
  const displayNote = isPlaceholder ? 'ここに備考を表示' : q.note;
  const position = isPlaceholder ? 0 : currentIndex + 1;

  return (
    <section aria-label="問題" className="bg-panel rounded-2xl border border-panel-edge shadow-md p-6 mb-6">
      {/* 上の行: 問題の番号と、問題を送る操作（前・今の位置・次）を1か所にまとめる */}
      <div className="flex flex-wrap items-center gap-3 mb-4">
        <span className="px-3 py-1 rounded-lg bg-lamp/15 text-lamp text-sm font-bold tabular-nums">
          No. {displayNo}
        </span>
        <div data-share-hide className="ml-auto flex items-center gap-2">
          <button
            type="button"
            onClick={() => dispatch({ type: 'question/prev' })}
            disabled={isFirst}
            className="flex items-center gap-1 pl-2 pr-3 py-2 rounded-xl text-sm font-semibold bg-panel-edge/60 text-ink hover:bg-panel-edge disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            <ChevronLeft size={16} />
            前の問題
          </button>
          <span className="min-w-16 text-center text-sm font-semibold text-ink-dim tabular-nums" aria-label={`${questions.length}問のうち${position}問目`}>
            {position} / {questions.length}
          </span>
          <button
            type="button"
            onClick={() => dispatch({ type: 'question/next' })}
            disabled={isLast}
            className="flex items-center gap-1 pl-3 pr-2 py-2 rounded-xl text-sm font-semibold bg-lamp text-stage hover:bg-lamp/85 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            次の問題
            <ChevronRight size={16} />
          </button>
          <Tooltip label="問題データを消去" align="end">
            <button
              type="button"
              onClick={() => {
                if (window.confirm('読み込んだ問題データを消去しますか？')) {
                  dispatch({ type: 'questions/clear' });
                }
              }}
              className="ml-2 p-2 rounded-lg text-ink-dim hover:text-ng hover:bg-ng/15 transition-colors"
              aria-label="問題データを消去"
            >
              <X size={16} />
            </button>
          </Tooltip>
        </div>
        {/* 画像には今の位置だけを写す */}
        <span data-share-only hidden className="ml-auto text-sm text-ink-dim tabular-nums">
          {position} / {questions.length}
        </span>
      </div>

      <div className="flex gap-6 h-36 overflow-hidden">
        {/* 左: 問題文 */}
        <div className="flex-[2] min-w-0 overflow-y-auto">
          <p className={LABEL}>問題</p>
          <p className={`text-lg whitespace-pre-wrap leading-relaxed ${isPlaceholder ? 'text-ink-dim/60' : 'text-ink'}`}>
            {displayQuestion}
          </p>
        </div>

        {/* 右: 答えと備考 */}
        <div className="flex-[1] min-w-0 overflow-y-auto">
          <p className={LABEL}>答え</p>
          <p className={`text-xl font-bold whitespace-pre-wrap leading-relaxed ${isPlaceholder ? 'text-lamp/40' : 'text-lamp'}`}>
            {displayAnswer}
          </p>
          <div className="mt-3">
            <p className={LABEL}>備考</p>
            <p className={`text-sm whitespace-pre-wrap ${isPlaceholder ? 'text-ink-dim/60' : 'text-ink-dim'}`}>
              {displayNote || (isPlaceholder ? '' : '—')}
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
