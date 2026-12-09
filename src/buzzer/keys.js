// キー入力を早押しの操作に読み替える純関数。e.code で見るので日本語入力が入っていても効く
const KEYS = { KeyO: 'correct', KeyX: 'wrong', KeyS: 'through', KeyR: 'reset' };

function isEditable(target) {
  if (!target) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(target.isContentEditable);
}

// 押しっぱなし・修飾キーつき・入力欄の中・モーダル表示中は無視して null を返す
export function keyToBuzzAction(e, { modalOpen = false } = {}) {
  if (e.repeat || e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return null;
  if (modalOpen || isEditable(e.target)) return null;
  return KEYS[e.code] ?? null;
}
