import { formatGap, ordinal } from '../../buzzer/actions.js';

// 早押しの着順の札（1st・2nd +0.246秒）。答える番の人は緑、ほかはアンバー。画面のコピーには写さない
export default function BuzzOrderBadge({ order, className = '' }) {
  return (
    <span data-share-hide className={`badge-in flex flex-col items-start leading-none ${className}`}>
      <span
        className={`px-2 py-1 rounded-lg text-base font-black tabular-nums shadow-sm ${
          order.current ? 'bg-ok text-white' : 'bg-lamp/15 text-lamp border border-lamp/40'
        }`}
      >
        {ordinal(order.n)}
      </span>
      {order.n > 1 && <span className="mt-0.5 text-[11px] font-semibold text-ink-dim tabular-nums">{formatGap(order.gapMs)}</span>}
    </span>
  );
}
