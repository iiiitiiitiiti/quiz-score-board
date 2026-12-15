// 押す人のスマホのボタンの設定（形・色・画面のどこでも押せるか）。そのスマホの中だけで使い、ボードには送らない
// 部屋が変わっても同じ好みを使うので、部屋ごとの記録（quiz-scoreboard:phone:v1）とは別のキーに置く
const LOOK_KEY = 'quiz-scoreboard:phone-look:v1';

// 形。class は src/index.css の .buzz-button.skin-*
export const BUTTON_SHAPES = [
  { id: 'round', label: '立体の丸' },
  { id: 'dome', label: 'クイズ番組風' },
  { id: 'key', label: 'キーボードのキー' },
  { id: 'flat', label: '平らな四角' },
];

// 待っているときの色。1番の緑・2番目以降の紺・押せないときの灰・押した瞬間の黄と見分けがつく色だけを置く
// face は面、rim は下の縁（立体に見せる影）
export const BUTTON_COLORS = [
  { id: 'red', label: '赤', face: '#ef4444', rim: '#b91c1c' },
  { id: 'orange', label: 'オレンジ', face: '#f97316', rim: '#c2410c' },
  { id: 'pink', label: 'ピンク', face: '#ec4899', rim: '#be185d' },
  { id: 'purple', label: '紫', face: '#8b5cf6', rim: '#6d28d9' },
  { id: 'sky', label: '水色', face: '#0ea5e9', rim: '#0369a1' },
];

export const DEFAULT_LOOK = { shape: 'round', color: 'red', anywhere: false };

// 読めない値・知らない値は既定に戻す
export function sanitizeLook(src) {
  const s = src && typeof src === 'object' ? src : {};
  return {
    shape: BUTTON_SHAPES.some((x) => x.id === s.shape) ? s.shape : DEFAULT_LOOK.shape,
    color: BUTTON_COLORS.some((x) => x.id === s.color) ? s.color : DEFAULT_LOOK.color,
    anywhere: s.anywhere === true,
  };
}

export function colorOf(look) {
  return BUTTON_COLORS.find((c) => c.id === look.color) ?? BUTTON_COLORS[0];
}

export function loadButtonLook() {
  try {
    return sanitizeLook(JSON.parse(localStorage.getItem(LOOK_KEY) ?? 'null'));
  } catch {
    return { ...DEFAULT_LOOK };
  }
}

export function saveButtonLook(look) {
  try {
    localStorage.setItem(LOOK_KEY, JSON.stringify(sanitizeLook(look)));
  } catch {
    // 保存できなくても今の画面では使える
  }
}
