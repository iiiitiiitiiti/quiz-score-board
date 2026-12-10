// スマホ早押しの設定と、子機が覚えておくものの保存（docs/design-buzzer.md「保存するもの」）
import { randomId, BUZZ_MODES } from './logic.js';

const SETTINGS_KEY = 'quiz-scoreboard:buzzer:v1';
const PHONE_KEY = 'quiz-scoreboard:phone:v1';
const ROOM_RE = /^[A-Za-z0-9]{8,40}$/;
const HOST_KEY_RE = /^[A-Za-z0-9]{16,40}$/;

function read(key) {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? 'null');
    return v && typeof v === 'object' ? v : null;
  } catch {
    return null;
  }
}

function write(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // 保存できなくても今の画面では使える
  }
}

export function isValidRoomId(id) {
  return typeof id === 'string' && ROOM_RE.test(id);
}

export function isValidHostKey(key) {
  return typeof key === 'string' && HOST_KEY_RE.test(key);
}

// ボード: 入れているか・部屋ID・誤答のあと・司会の合言葉
export function loadBuzzerSettings() {
  const src = read(SETTINGS_KEY) ?? {};
  const settings = {
    enabled: src.enabled === true,
    roomId: isValidRoomId(src.roomId) ? src.roomId : randomId(22),
    mode: BUZZ_MODES.includes(src.mode) ? src.mode : 'endless',
    hostKey: isValidHostKey(src.hostKey) ? src.hostKey : randomId(22),
  };
  // 作った値は書いておく。書かないと再読み込みのたびに変わる
  if (settings.roomId !== src.roomId || settings.hostKey !== src.hostKey) write(SETTINGS_KEY, settings);
  return settings;
}

export function saveBuzzerSettings(settings) {
  write(SETTINGS_KEY, settings);
}

function isBinding(b) {
  if (!b || typeof b !== 'object') return false;
  if (b.kind === 'player') return typeof b.playerId === 'string';
  if (b.kind === 'member') return typeof b.slotId === 'string' && typeof b.name === 'string';
  return false;
}

// 子機: 部屋IDごとの clientId・役割・選んだ人
export function loadPhoneEntry(roomId) {
  const all = read(PHONE_KEY) ?? {};
  const src = all[roomId] ?? {};
  const entry = {
    clientId: typeof src.clientId === 'string' && src.clientId.length >= 8 ? src.clientId : randomId(16),
    role: src.role === 'player' || src.role === 'viewer' || src.role === 'host' ? src.role : null,
    binding: isBinding(src.binding) ? src.binding : null,
  };
  if (entry.clientId !== src.clientId) savePhoneEntry(roomId, entry);
  return entry;
}

export function savePhoneEntry(roomId, patch) {
  const all = read(PHONE_KEY) ?? {};
  // 古い部屋の記録をためこまない
  const rooms = Object.keys(all).filter((k) => k !== roomId).slice(-9);
  const next = Object.fromEntries(rooms.map((k) => [k, all[k]]));
  next[roomId] = { ...(all[roomId] ?? {}), ...patch };
  write(PHONE_KEY, next);
}
