import { initialState, clampIndex, withStarterTeams, QUESTION_PLACEHOLDER_INDEX } from './initialState.js';
import { PLAY_FIELDS, applyAnswer, applyBoardAnswers, initialPlayFields, normalizeRule, getRule, poolKey } from '../rules/index.js';

// 変わったプレイヤーの PLAY_FIELDS だけを前後の値で残す
function diffPlayers(before, after) {
  const beforeById = new Map(before.map((p) => [p.id, p]));
  const changes = [];
  for (const p of after) {
    const old = beforeById.get(p.id);
    if (!old) continue;
    const b = {};
    const a = {};
    for (const key of PLAY_FIELDS) {
      if (old[key] !== p[key]) {
        b[key] = old[key];
        a[key] = p[key];
      }
    }
    if (Object.keys(a).length > 0) changes.push({ id: p.id, before: b, after: a });
  }
  return changes;
}

// undo は before、redo は after を書き戻す。今いないプレイヤー（枠）の分は無視する
// 履歴はルールを変えると消えるので、相手は常に今のルールの欄でよい
function applyEntry(state, entry, side) {
  if (entry.type !== 'answer/record') return state;
  const byId = new Map(entry.changes.map((c) => [c.id, c[side]]));
  const key = poolKey(state.rule);
  return {
    ...state,
    [key]: state[key].map((p) => (byId.has(p.id) ? { ...p, ...byId.get(p.id) } : p)),
    questionNo: entry.questionNo[side],
  };
}

function resetPlayFields(players, rule) {
  const fields = initialPlayFields(rule);
  return players.map((p) => ({ ...p, ...fields }));
}

const NO_HISTORY = { history: [], historyIndex: -1 };

// チームと枠の数を変えられるのは試合前だけ（番号は試合中固定のため）
export function canEditTeams(state) {
  return state.historyIndex < 0 && state.questionNo === 0;
}

function trimmed(v) {
  return String(v ?? '').trim();
}

// 今あるチームが収まらない上限か。収まらなければ知らせる文、収まれば空文字
export function teamLimitError(rule, teams, slots) {
  if (!getRule(rule.id).usesTeams) return '';
  for (const t of teams) {
    const own = slots.filter((s) => s.teamId === t.id);
    if (own.length > rule.params.slots) return `「${t.name}」に枠が${own.length}つあります。枠を減らすか、枠の上限を${own.length}以上にしてください。`;
    const most = Math.max(0, ...own.map((s) => s.members.length));
    if (most > rule.params.members) return `「${t.name}」に${most}人の枠があります。人を減らすか、人数の上限を${most}以上にしてください。`;
  }
  return '';
}

function updateSlotMembers(state, id, fn) {
  return { ...state, slots: state.slots.map((s) => (s.id === id ? { ...s, members: fn(s.members) } : s)) };
}

export function appReducer(state, action) {
  switch (action.type) {
    case 'rule/set': {
      // 点数の意味が変わるため、PLAY_FIELDS・問題の数・履歴を戻す（確認は画面側で出す）
      const rule = normalizeRule(action.payload);
      if (teamLimitError(rule, state.teams, state.slots)) return state;
      // チーム戦に切り替えたときチームが無ければ2つ用意する
      const teams = withStarterTeams(rule, state.teams);
      return {
        ...state,
        rule,
        teams,
        players: resetPlayFields(state.players, rule),
        slots: resetPlayFields(state.slots, rule),
        questionNo: 0,
        history: [],
        historyIndex: -1,
      };
    }

    case 'player/add': {
      const name = String(action.payload.name ?? '').trim();
      if (!name) return state;
      const duplicate = state.players.some((p) => p.name === name);
      if (duplicate) return state;
      return {
        ...state,
        players: [
          ...state.players,
          { id: crypto.randomUUID(), name, locked: false, ...initialPlayFields(state.rule) },
        ],
      };
    }

    case 'player/rename': {
      const { id } = action.payload;
      const name = String(action.payload.name ?? '').trim();
      if (!name) return state;
      const duplicate = state.players.some((p) => p.id !== id && p.name === name);
      if (duplicate) return state;
      return {
        ...state,
        players: state.players.map((p) => (p.id === id ? { ...p, name } : p)),
      };
    }

    case 'player/remove': {
      // entry を消すと、その entry がほかの人に与えた変化まで消えて undo が食い違う。
      // そのため entry は残し、消した人の changes だけ取り除く。historyIndex は触らない
      const playerId = action.payload.id;
      const players = state.players.filter((p) => p.id !== playerId);
      const history = state.history.map((h) =>
        h.type === 'answer/record'
          ? { ...h, changes: h.changes.filter((c) => c.id !== playerId) }
          : h
      );
      return { ...state, players, history };
    }

    case 'answer/record': {
      const { playerId, result } = action.payload; // result: ANSWER_RESULTS のどれか。スルーは playerId が null
      const key = poolKey(state.rule);
      const next = applyAnswer(state.rule, state[key], state.questionNo, playerId, result);
      if (!next) return state;

      const entry = {
        type: 'answer/record',
        playerId,
        result,
        changes: diffPlayers(state[key], next.players),
        questionNo: { before: state.questionNo, after: next.questionNo },
        timestamp: Date.now(),
      };

      const history = state.history
        .slice(0, state.historyIndex + 1)
        .concat(entry);

      return {
        ...state,
        [key]: next.players,
        questionNo: next.questionNo,
        history,
        historyIndex: history.length - 1,
      };
    }

    // ボード解答の1問分。全員の○✕を1件の履歴にまとめ、元に戻すも1回で全員分が戻る
    case 'answer/board': {
      const next = applyBoardAnswers(state.rule, state.players, state.questionNo, action.payload.marks);
      if (!next) return state;
      const history = state.history.slice(0, state.historyIndex + 1).concat({
        type: 'answer/record',
        playerId: null,
        result: 'board',
        changes: diffPlayers(state.players, next.players),
        questionNo: { before: state.questionNo, after: next.questionNo },
        timestamp: Date.now(),
      });
      return { ...state, players: next.players, questionNo: next.questionNo, history, historyIndex: history.length - 1 };
    }

    case 'history/undo': {
      if (state.historyIndex < 0) return state;
      const entry = state.history[state.historyIndex];
      return { ...applyEntry(state, entry, 'before'), historyIndex: state.historyIndex - 1 };
    }

    case 'history/redo': {
      const nextIndex = state.historyIndex + 1;
      if (nextIndex >= state.history.length) return state;
      const entry = state.history[nextIndex];
      return { ...applyEntry(state, entry, 'after'), historyIndex: nextIndex };
    }

    case 'title/update': {
      const title = String(action.payload.title ?? '');
      return { ...state, title };
    }

    case 'questions/import': {
      return {
        ...state,
        questions: action.payload.questions,
        currentIndex: QUESTION_PLACEHOLDER_INDEX,
        ui: { ...state.ui, importError: '' },
      };
    }

    case 'questions/clear': {
      return {
        ...state,
        questions: [],
        currentIndex: 0,
        ui: { ...state.ui, importError: '' },
      };
    }

    case 'question/next': {
      return {
        ...state,
        currentIndex: clampIndex(state.currentIndex + 1, state.questions),
      };
    }

    case 'question/prev': {
      return {
        ...state,
        currentIndex: clampIndex(state.currentIndex - 1, state.questions),
      };
    }

    case 'player/reorder': {
      const { from, to } = action.payload;
      if (from === to || from == null || to == null) return state;
      const players = [...state.players];
      const [moved] = players.splice(from, 1);
      players.splice(to, 0, moved);
      return { ...state, players };
    }

    case 'player/toggleLock': {
      const { id } = action.payload;
      return {
        ...state,
        players: state.players.map((p) =>
          p.id === id ? { ...p, locked: !p.locked } : p
        ),
      };
    }

    case 'scores/reset': {
      return {
        ...state,
        players: resetPlayFields(state.players, state.rule).map((p) => ({ ...p, locked: false })),
        slots: resetPlayFields(state.slots, state.rule),
        questionNo: 0,
        history: [],
        historyIndex: -1,
      };
    }

    case 'team/add': {
      const name = trimmed(action.payload.name);
      if (!name || !canEditTeams(state) || state.teams.some((t) => t.name === name)) return state;
      return { ...state, ...NO_HISTORY, teams: [...state.teams, { id: crypto.randomUUID(), name }] };
    }

    case 'team/rename': {
      const { id } = action.payload;
      const name = trimmed(action.payload.name);
      if (!name || state.teams.some((t) => t.id !== id && t.name === name)) return state;
      return { ...state, teams: state.teams.map((t) => (t.id === id ? { ...t, name } : t)) };
    }

    case 'team/remove': {
      const { id } = action.payload;
      if (!canEditTeams(state)) return state;
      return {
        ...state,
        ...NO_HISTORY,
        teams: state.teams.filter((t) => t.id !== id),
        slots: state.slots.filter((s) => s.teamId !== id),
      };
    }

    case 'slot/add': {
      const { teamId } = action.payload;
      const name = trimmed(action.payload.name);
      if (!name || !canEditTeams(state) || !state.teams.some((t) => t.id === teamId)) return state;
      if (state.slots.filter((s) => s.teamId === teamId).length >= state.rule.params.slots) return state;
      return {
        ...state,
        ...NO_HISTORY,
        slots: [...state.slots, { id: crypto.randomUUID(), teamId, members: [name], ...initialPlayFields(state.rule) }],
      };
    }

    case 'slot/remove': {
      if (!canEditTeams(state)) return state;
      return { ...state, ...NO_HISTORY, slots: state.slots.filter((s) => s.id !== action.payload.id) };
    }

    case 'member/add': {
      const name = trimmed(action.payload.name);
      if (!name) return state;
      return updateSlotMembers(state, action.payload.slotId, (m) =>
        m.length < state.rule.params.members ? [...m, name] : m
      );
    }

    case 'member/rename': {
      const name = trimmed(action.payload.name);
      if (!name) return state;
      return updateSlotMembers(state, action.payload.slotId, (m) => m.map((n, i) => (i === action.payload.index ? name : n)));
    }

    // 枠には1人以上残す
    case 'member/remove': {
      return updateSlotMembers(state, action.payload.slotId, (m) =>
        m.length > 1 ? m.filter((_, i) => i !== action.payload.index) : m
      );
    }

    case 'app/clear': {
      return initialState;
    }

    case 'ui/setImportError': {
      return {
        ...state,
        ui: { ...state.ui, importError: action.payload.message },
      };
    }

    default:
      return state;
  }
}
