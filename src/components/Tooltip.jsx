const ALIGN = {
  center: 'left-1/2 -translate-x-1/2',
  end: 'right-0',
};

// ホバーとキーボード操作で出す短い説明。無効なボタンでも出るよう、ボタンではなく外側の枠で受ける
export default function Tooltip({ label, align = 'center', children, ...rest }) {
  return (
    <span {...rest} className="group/tip relative inline-flex">
      {children}
      <span
        aria-hidden="true"
        className={`hidden group-hover/tip:block group-has-[:focus-visible]/tip:block absolute top-full mt-1.5 z-40 px-2 py-1 rounded-lg bg-ink text-white text-xs font-semibold whitespace-nowrap pointer-events-none ${ALIGN[align]}`}
      >
        {label}
      </span>
    </span>
  );
}
