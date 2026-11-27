import Papa from 'papaparse';

// 列名は Figma プラグイン「CSV to B5 Frames」と共通（docs/decisions/002）。英語の列名は以前の形式。
const QUESTION_HEADERS = ['問題文', 'Question'];
const ANSWER_HEADERS = ['解答', 'Answer'];
const MARKED_NOTE_HEADERS = [
  ['別解', '○：'],
  ['もう1回', '△：'],
  ['誤答', '×：'],
];

function normalizeHeader(value) {
  return String(value ?? '').replace(/^\uFEFF/, '').trim();
}

function cell(row, key) {
  return String(row[key] ?? '').trim();
}

function firstFilled(row, keys) {
  for (const key of keys) {
    const value = cell(row, key);
    if (value) return value;
  }
  return '';
}

function buildNote(row) {
  const lines = [cell(row, '英語など')];
  for (const [key, mark] of MARKED_NOTE_HEADERS) {
    for (const line of cell(row, key).split(/\r?\n/)) {
      if (line.trim()) lines.push(mark + line.trim());
    }
  }
  lines.push(cell(row, '補足'), cell(row, 'Note'));
  return lines.filter(Boolean).join('\n');
}

/**
 * CSV の文字列を受け取り、正規化済み問題配列を返す
 * @param {string} csvText
 * @returns {Array<{no: string, question: string, answer: string, note: string}>}
 */
export function parseQuestionsText(csvText) {
  const text = String(csvText ?? '').replace(/^\uFEFF/, '');

  const result = Papa.parse(text, {
    header: true,
    skipEmptyLines: 'greedy',
    transformHeader: normalizeHeader,
  });

  // 列数が合わない行は、プラグインと同じく足りない列を空欄として読む
  const errors = result.errors.filter((e) => e.type !== 'FieldMismatch');
  if (errors.length > 0) {
    const msg = errors[0]?.message ?? 'CSV の解析に失敗しました。';
    throw new Error(`CSV 解析エラー: ${msg}`);
  }

  const headers = result.meta.fields ?? [];
  for (const names of [QUESTION_HEADERS, ANSWER_HEADERS]) {
    if (!names.some((name) => headers.includes(name))) {
      throw new Error(
        `CSV の1行目に「${names[0]}」の列が見つかりません。「問題文」と「解答」の列が必要です。`
      );
    }
  }

  const rows = result.data.map((row, index) => ({
    no: cell(row, 'No') || String(index + 1),
    question: firstFilled(row, QUESTION_HEADERS),
    answer: firstFilled(row, ANSWER_HEADERS),
    note: buildNote(row),
  }));

  const valid = rows.filter(
    (r) => r.question || r.answer || r.note || r.no
  );

  if (valid.length === 0) {
    throw new Error('CSV に有効な問題データが含まれていません。');
  }

  return valid;
}

/**
 * File オブジェクトを受け取り、正規化済み問題配列を返す
 * @param {File} file
 * @returns {Promise<Array<{no: string, question: string, answer: string, note: string}>>}
 */
export function parseQuestionsCsv(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = (e) => {
      try {
        resolve(parseQuestionsText(e.target.result));
      } catch (err) {
        reject(err);
      }
    };

    reader.onerror = () => {
      reject(new Error('ファイルの読み込みに失敗しました。'));
    };

    reader.readAsText(file, 'UTF-8');
  });
}
