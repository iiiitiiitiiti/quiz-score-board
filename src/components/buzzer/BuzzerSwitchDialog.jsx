import { useEffect } from 'react';

// スマホ早押しを入れる・止めるときの確認。点数と履歴を引き継ぐか最初に戻すかを選ぶ
export default function BuzzerSwitchDialog({ enabling, onConfirm, onCancel }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onCancel(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onCancel}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="buzzer-switch-title"
        className="w-full max-w-md bg-panel rounded-2xl shadow-xl p-6 flex flex-col gap-4"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="buzzer-switch-title" className="text-lg font-bold text-ink">
          {enabling ? 'スマホ早押しを入れます' : 'スマホ早押しを止めます'}
        </h2>
        <p className="text-sm text-ink-dim">
          {enabling
            ? '参加者のスマホが早押しボタンになります。今の点数はどうしますか？'
            : '全部のスマホが外れ、今までどおりのボードに戻ります。今の点数はどうしますか？'}
        </p>
        <div className="flex flex-col gap-2">
          <button
            type="button"
            autoFocus
            onClick={() => onConfirm(false)}
            className="px-4 py-2.5 rounded-xl text-sm font-bold bg-lamp text-stage hover:bg-lamp/85 transition-colors"
          >
            点数と履歴を引き継ぐ
          </button>
          <button
            type="button"
            onClick={() => onConfirm(true)}
            className="px-4 py-2.5 rounded-xl text-sm font-bold bg-panel-edge/60 text-ink hover:bg-panel-edge transition-colors"
          >
            点数を最初に戻す
          </button>
          <button type="button" onClick={onCancel} className="px-4 py-2 rounded-xl text-sm text-ink-dim hover:text-ink">
            やめる
          </button>
        </div>
      </div>
    </div>
  );
}
