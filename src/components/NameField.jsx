import { useState } from 'react';

// クリックで編集できる名前
export function EditableName({ name, onRename, className, label }) {
  const [draft, setDraft] = useState(null);

  const commit = () => {
    onRename(draft);
    setDraft(null);
  };

  if (draft !== null) {
    return (
      <input
        autoFocus
        type="text"
        value={draft}
        maxLength={30}
        aria-label={label}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) commit();
          if (e.key === 'Escape' && !e.nativeEvent.isComposing) setDraft(null);
        }}
        className={`${className} w-full min-w-0 bg-transparent border-b-2 border-lamp outline-none`}
      />
    );
  }
  return (
    <button
      type="button"
      onClick={() => setDraft(name)}
      title="クリックして名前を編集"
      className={`${className} min-w-0 text-left wrap-anywhere hover:text-lamp transition-colors`}
    >
      {name}
    </button>
  );
}

// 押すと入力欄になる追加ボタン。keepOpen なら続けて入力できる
export function AddName({ label, icon, placeholder, onAdd, isDuplicate, keepOpen = false, buttonClassName }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');

  const close = () => {
    setName('');
    setOpen(false);
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    const value = name.trim();
    if (!value || isDuplicate?.(value)) return;
    onAdd(value);
    setName('');
    if (!keepOpen) setOpen(false);
  };

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className={buttonClassName}>
        {icon}
        {label}
      </button>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-wrap items-center gap-2">
      <input
        autoFocus
        type="text"
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          // 変換確定の Enter で送信しない
          if (e.key === 'Enter' && e.nativeEvent.isComposing) e.preventDefault();
          if (e.key === 'Escape' && !e.nativeEvent.isComposing) close();
        }}
        placeholder={placeholder}
        aria-label={placeholder}
        maxLength={30}
        className="px-3 py-2 rounded-xl bg-panel border border-panel-edge text-ink text-sm placeholder:text-ink-dim focus:outline-none focus:ring-2 focus:ring-lamp w-36"
      />
      <button
        type="submit"
        className="px-3 py-2 rounded-xl text-sm font-semibold bg-lamp text-stage hover:bg-lamp/85 transition-colors"
      >
        追加
      </button>
      <button
        type="button"
        onClick={close}
        className="px-3 py-2 rounded-xl text-sm font-semibold bg-panel text-ink hover:bg-panel-edge transition-colors"
      >
        閉じる
      </button>
      {isDuplicate?.(name.trim()) && <p className="w-full text-xs text-ng">同じ名前のチームがあります</p>}
    </form>
  );
}
