import { defaultRule, getRule } from '../rules/index.js';

// questions がインポート済みだがまだ問題を表示していない状態を表す sentinel 値
export const QUESTION_PLACEHOLDER_INDEX = -1;

export function isQuestionPlaceholder(index) {
  return index === QUESTION_PLACEHOLDER_INDEX;
}

// チーム戦のルールでチームが1つも無いときに用意する2チーム。足すのは「チームを追加」から
// ルールを切り替えたとき（reducer の rule/set）と、保存を読み込んだとき（persistence の loadState）に使う
export function withStarterTeams(rule, teams) {
  if (!getRule(rule.id).usesTeams || teams.length > 0) return teams;
  return ['チームA', 'チームB'].map((name) => ({ id: crypto.randomUUID(), name }));
}

export const initialState = {
  title: 'クイズ得点板',
  rule: defaultRule(), // { id, params }。一覧は src/rules/index.js
  questionNo: 0, // 終わった問題の数。○で1進む（今の問題は questionNo + 1）
  players: [],
  // [{ id, name, locked, ...PLAY_FIELDS }]（PLAY_FIELDS は src/rules/helpers.js）
  // チーム戦のルールだけが使う。ほかのルールに変えても残す
  teams: [],
  // [{ id, name }]
  slots: [],
  // [{ id, teamId, members: [名前], ...PLAY_FIELDS }]
  questions: [],
  // [{ no: string, question: string, answer: string, note: string }]
  currentIndex: 0,
  history: [],
  // [{ type: 'answer/record', playerId, result, changes: [{ id, before, after }], questionNo: { before, after }, timestamp }]
  historyIndex: -1,
  ui: {
    importError: '',
  },
};

export function clampIndex(index, questions) {
  if (questions.length === 0) return 0;
  return Math.min(Math.max(index, QUESTION_PLACEHOLDER_INDEX), questions.length - 1);
}
