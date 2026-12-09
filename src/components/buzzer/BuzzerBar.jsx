import { useSyncExternalStore } from 'react';
import { SkipForward, RotateCcw, Volume2 } from 'lucide-react';
import { getRule } from '../../rules/index.js';
import { formatGap, throughAction, canThrough } from '../../buzzer/actions.js';
import { canJudge } from '../../buzzer/eligibility.js';
import { orderRows } from '../../buzzer/logic.js';
import { audioReady, subscribeAudio, unlockAudio } from '../../buzzer/sound.js';

const SMALL_BUTTON = 'flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-panel-edge/60 hover:bg-panel-edge text-ink text-sm font-semibold transition-colors active:scale-95 disabled:cursor-not-allowed disabled:opacity-50';

// 早押しの帯: 押した順・答える番の○✕・スルー・リセット
export default function BuzzerBar({ app, buzz, dispatch }) {
  const soundOk = useSyncExternalStore(subscribeAudio, audioReady);
  const def = getRule(app.rule.id);
  const rows = orderRows(buzz, app);
  const current = rows.find((r) => r.current);
  const judgeOff = !current || canJudge(app, current.targetId) != null;

  const judge = (result) => {
    if (judgeOff) return;
    dispatch({ type: 'answer/record', payload: { playerId: current.targetId, result } });
  };

  return (
    <section data-share-hide aria-label="早押し" className="mb-4 bg-panel rounded-2xl border-2 border-lamp/40 px-4 py-3">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex-1 min-w-48" aria-live="polite">
          {buzz.testing ? (
            <p className="text-2xl font-black text-ink-dim">接続テスト中 <span className="text-sm font-semibold">押しても順番には入りません</span></p>
          ) : rows.length === 0 ? (
            <p className="text-2xl font-black text-ink-dim">押してください</p>
          ) : (
            <p className="flex items-baseline gap-2 min-w-0">
              <span className="text-sm font-bold text-ok whitespace-nowrap">{current ? `${current.n}番` : '1番'}</span>
              <span className="text-3xl font-black text-ink truncate">{current ? current.name : rows[0].name}</span>
              {current && current.n > 1 && <span className="text-sm text-ink-dim tabular-nums">{formatGap(current.gapMs)}</span>}
            </p>
          )}
        </div>

        {current && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => judge('correct')}
              disabled={judgeOff}
              className="w-16 py-2 rounded-xl bg-ok/15 hover:bg-ok/30 text-ok font-bold text-2xl border border-ok/40 transition-colors active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
              aria-label={`${current.name} に${def.labels.correct}（O キー）`}
            >
              {def.labels.correct}
            </button>
            <button
              type="button"
              onClick={() => judge('wrong')}
              disabled={judgeOff}
              className="w-16 py-2 rounded-xl bg-ng/15 hover:bg-ng/30 text-ng font-bold text-2xl border border-ng/40 transition-colors active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
              aria-label={`${current.name} に${def.labels.wrong}（X キー）`}
            >
              {def.labels.wrong}
            </button>
          </div>
        )}

        <div className="flex items-center gap-2">
          {!soundOk && (
            <button type="button" onClick={unlockAudio} className={`${SMALL_BUTTON} bg-lamp/15 text-lamp border border-lamp/40`}>
              <Volume2 size={15} />
              音を有効にする
            </button>
          )}
          <button type="button" onClick={() => dispatch(throughAction(app))} disabled={!canThrough(app)} className={SMALL_BUTTON} aria-label="スルー（S キー）">
            <SkipForward size={15} />
            スルー
          </button>
          <button type="button" onClick={() => dispatch({ type: 'buzz/reset' })} className={SMALL_BUTTON} aria-label="押した順をリセット（R キー）">
            <RotateCcw size={15} />
            リセット
          </button>
        </div>
      </div>

      {rows.length > 0 && (
        <ol className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
          {rows.map((r) => (
            <li key={r.targetId} className={`tabular-nums ${r.current ? 'font-bold text-ok' : 'text-ink'}`}>
              {r.n}番 {r.name}
              {r.n > 1 && <span className="ml-1 text-ink-dim">{formatGap(r.gapMs)}</span>}
            </li>
          ))}
        </ol>
      )}
      <p className="mt-1 text-xs text-ink-dim">キー: O ○ ／ X ✕ ／ S スルー ／ R リセット</p>
    </section>
  );
}
