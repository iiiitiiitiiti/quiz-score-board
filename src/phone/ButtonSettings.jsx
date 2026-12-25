import { useDialog } from '../lib/useDialog.js';
import { BUTTON_COLORS, BUTTON_SHAPES, colorOf } from './buttonLook.js';

const PICK = 'flex flex-col items-center gap-1.5 rounded-xl border-2 p-2 transition-colors';
const pickTone = (on) => (on ? 'border-lamp bg-lamp/10 text-ink font-bold' : 'border-transparent text-ink-dim');

// 押す画面の下から出す設定。画面全体は覆わず、上に見えているボタンはこの間も押せる
// スマホを横に持つと画面より高くなるので、中をスクロールさせて「閉じる」は上に残す
export default function ButtonSettings({ look, onChange, onClose, sheetRef }) {
  const dialogRef = useDialog(onClose);
  const color = colorOf(look);
  const set = (patch) => onChange({ ...look, ...patch });

  return (
    <div
      ref={(node) => {
        dialogRef.current = node;
        if (sheetRef) sheetRef.current = node;
      }}
      role="dialog"
      aria-modal="false"
      aria-labelledby="button-settings-title"
      className="sheet-in fixed inset-x-0 bottom-0 z-40 mx-auto max-w-md max-h-[100dvh] overflow-y-auto overscroll-contain rounded-t-2xl bg-panel border-t border-panel-edge shadow-[0_-8px_24px_rgb(0_0_0/0.12)] px-4 pb-[max(1rem,env(safe-area-inset-bottom))] flex flex-col gap-3 select-none"
    >
      <div className="sticky top-0 z-10 bg-panel pt-3 flex items-center">
        <h2 id="button-settings-title" className="flex-1 font-bold">ボタンの設定</h2>
        <button type="button" data-autofocus onClick={onClose} className="px-4 py-2.5 rounded-lg text-sm font-bold bg-panel-edge/60 active:bg-panel-edge">
          閉じる
        </button>
      </div>

      <fieldset>
        <legend className="text-sm text-ink-dim mb-1">形</legend>
        <div className="grid grid-cols-4 gap-1">
          {BUTTON_SHAPES.map((sh) => (
            <button key={sh.id} type="button" aria-pressed={look.shape === sh.id} onClick={() => set({ shape: sh.id })} className={`${PICK} ${pickTone(look.shape === sh.id)}`}>
              <span className="h-14 flex items-center justify-center" aria-hidden="true">
                <span
                  className={`buzz-button buzz-mini skin-${sh.id} block w-9 h-9`}
                  style={{ '--face': color.face, '--rim': color.rim }}
                />
              </span>
              <span className="text-xs leading-tight text-center">{sh.label}</span>
            </button>
          ))}
        </div>
      </fieldset>

      <fieldset>
        <legend className="text-sm text-ink-dim mb-1">色</legend>
        <div className="flex justify-between gap-1">
          {BUTTON_COLORS.map((c) => (
            <button
              key={c.id}
              type="button"
              aria-pressed={look.color === c.id}
              aria-label={c.label}
              onClick={() => set({ color: c.id })}
              className={`h-12 w-12 rounded-full flex items-center justify-center border-2 ${look.color === c.id ? 'border-ink' : 'border-transparent'}`}
            >
              <span className="block h-9 w-9 rounded-full" style={{ background: c.face, boxShadow: `0 3px 0 ${c.rim}` }} />
            </button>
          ))}
        </div>
      </fieldset>

      <button
        type="button"
        role="switch"
        aria-checked={look.anywhere}
        onClick={() => set({ anywhere: !look.anywhere })}
        className="flex items-center gap-3 rounded-xl px-1 py-2 text-left"
      >
        <span className="flex-1 min-w-0">
          <span className="block font-bold">画面のどこでも押せる</span>
          <span className="block text-xs text-ink-dim">スマホを持つ指が画面に触れても押したことになります</span>
        </span>
        <span className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${look.anywhere ? 'bg-lamp' : 'bg-panel-edge'}`} aria-hidden="true">
          <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-[left] ${look.anywhere ? 'left-[1.375rem]' : 'left-0.5'}`} />
        </span>
      </button>
    </div>
  );
}
