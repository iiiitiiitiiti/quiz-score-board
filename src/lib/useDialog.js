import { useEffect, useRef } from 'react';

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

// 重ねて出す画面（ダイアログ）のキーボード操作をそろえる
// - 開いたら中へフォーカスを移す（data-autofocus の付いたものが先。無ければ最初の押せるもの）
// - Tab は中だけを回る
// - Esc で閉じる
// - 閉じたら開く前の場所へ戻す
export function useDialog(onClose) {
  const ref = useRef(null);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });

  useEffect(() => {
    const node = ref.current;
    if (!node) return undefined;
    const before = document.activeElement;
    if (!node.contains(document.activeElement)) {
      (node.querySelector('[data-autofocus]') ?? node.querySelector(FOCUSABLE) ?? node).focus();
    }
    const onKey = (e) => {
      if (e.key === 'Escape' && !e.isComposing) {
        e.stopPropagation();
        closeRef.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const items = [...node.querySelectorAll(FOCUSABLE)].filter((el) => el.offsetParent !== null);
      if (items.length === 0) {
        e.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const inside = node.contains(document.activeElement);
      if (e.shiftKey && (!inside || document.activeElement === first)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (!inside || document.activeElement === last)) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      if (before instanceof HTMLElement && document.contains(before)) before.focus();
    };
  }, []);

  return ref;
}
