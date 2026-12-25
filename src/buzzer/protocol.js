// 親機と子機のあいだのメッセージ（docs/design-buzzer.md「通信の約束」）
// すべてに v（プロトコル版）と t（種類）を付ける
// 2: 答えの送信に box（置き場の番号）を足し、早押しと答えの状態を並べて送るようにした
// 3: 司会の操作に ok（答えが消えることを確かめたか）を足した
export const PROTOCOL_VERSION = 3;
export const NAME_MAX = 30;
export const MAX_PLAYERS = 15;
export const MAX_VIEWERS = 10;
export const MAX_HOSTS = 1; // 司会のリモコン（参加用の QR から「司会」を選ぶ）
export const HOST_OPS = [
  'correct', 'wrong', 'convert', 'through', 'reset', 'undo', 'redo',
  // ボード解答: 1人を開く・全員を開く・受け付けに戻す・残りを全員✕・○✕の印を付ける／外す・確定
  'boardOpen', 'boardOpenAll', 'boardReopen', 'boardRestWrong', 'boardCorrect', 'boardWrong', 'boardClear', 'boardCommit',
];
// 付ける相手（target）が要る操作
export const TARGET_OPS = ['correct', 'wrong', 'convert', 'boardOpen', 'boardCorrect', 'boardWrong', 'boardClear'];
// PeerJS 1.5.5 の JSON は 16,300 バイト以上を送れない。余裕を見てこれを超えたら分ける
export const PART_BYTES = 15000;

export const PEER_PREFIX = 'qsb-';
export const ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

export function msg(t, body = {}) {
  return { v: PROTOCOL_VERSION, t, ...body };
}

const isStr = (v, max = 200) => typeof v === 'string' && v.length > 0 && v.length <= max;
const isInt = (v) => Number.isInteger(v) && v >= 0;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

export function cleanName(v) {
  return typeof v === 'string' ? v.trim().slice(0, NAME_MAX) : '';
}

export function isValidBinding(b) {
  if (b == null) return true;
  if (typeof b !== 'object') return false;
  if (b.kind === 'player') return isStr(b.playerId);
  if (b.kind === 'member') return isStr(b.slotId) && isStr(b.name, 100);
  return false;
}

// 子機から親機へのメッセージの形を確かめる。版違いは 'version'、形違いは null、正しければ msg
export function checkFromPhone(m) {
  if (!m || typeof m !== 'object') return null;
  if (m.v !== PROTOCOL_VERSION) return 'version';
  switch (m.t) {
    case 'hello':
      // ask: 司会がもういるときに、今の司会へ交代を頼む
      if (m.role === 'host') return isStr(m.clientId, 64) && (m.ask == null || typeof m.ask === 'boolean') ? m : null;
      return isStr(m.clientId, 64) && (m.role === 'player' || m.role === 'viewer') && isValidBinding(m.binding) ? m : null;
    case 'select':
      // binding が null なら選び直し（未選択に戻す）
      return 'binding' in m && isValidBinding(m.binding) ? m : null;
    case 'addName':
      return typeof m.name === 'string' && (m.teamId == null || isStr(m.teamId)) ? m : null;
    case 'press':
      return isInt(m.seq) && isStr(m.boot, 64) && typeof m.boardBoot === 'string' && isInt(m.epoch) ? m : null;
    // ボード解答の答え。box は見ていた置き場の番号。中身の長さと空白は親機でそろえる（cleanAnswer）
    case 'answer':
      return isInt(m.seq) && isStr(m.boot, 64) && typeof m.boardBoot === 'string' && isInt(m.box) && isStr(m.text, 1000) ? m : null;
    // 司会のリモコンの操作。見ていた画面の印（boardBoot・epoch・stamp・seen＝見ていた答える番）を一緒に送る。○✕は target に付ける人
    case 'cmd':
      return HOST_OPS.includes(m.op) && isInt(m.seq) && isStr(m.boot, 64) && typeof m.boardBoot === 'string'
        && isInt(m.epoch) && isInt(m.stamp) && (m.target == null || isStr(m.target)) && (m.seen == null || isStr(m.seen))
        && (m.rev == null || isInt(m.rev)) && (m.ok == null || typeof m.ok === 'boolean')
        ? m : null;
    // 司会が交代の頼みに答える。allow が true なら頼んだスマホへ司会を渡す
    case 'handover':
      return isStr(m.clientId, 64) && typeof m.allow === 'boolean' ? m : null;
    case 'ping':
      return isNum(m.sentAt) && (m.rtt == null || isNum(m.rtt)) ? m : null;
    default:
      return null;
  }
}

function byteLength(text) {
  return new TextEncoder().encode(text).length;
}

// 大きいメッセージを part に分ける。小さければそのまま1件
export function splitMessage(m, id, limit = PART_BYTES) {
  const text = JSON.stringify(m);
  if (byteLength(text) <= limit) return [m];
  // 文字数で切る。日本語は1文字3バイトなので limit / 3 文字ずつにすれば必ず収まる
  const size = Math.floor(limit / 3);
  const chunks = [];
  for (let i = 0; i < text.length; i += size) chunks.push(text.slice(i, i + size));
  return chunks.map((chunk, i) => msg('part', { id, i, n: chunks.length, chunk }));
}

// 分けて届いた part を組み立てる。そろったら元のメッセージ、まだなら null
export function createJoiner() {
  let current = null;
  return (m) => {
    if (m.t !== 'part') return m;
    if (!current || current.id !== m.id) current = { id: m.id, parts: new Array(m.n).fill(null) };
    current.parts[m.i] = m.chunk;
    if (current.parts.some((p) => p == null)) return null;
    const text = current.parts.join('');
    current = null;
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  };
}
