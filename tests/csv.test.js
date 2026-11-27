import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseQuestionsText } from '../src/lib/csv.js';

test('以前の形式（No, Question, Answer, Note）をそのまま読む', () => {
  const rows = parseQuestionsText('No,Question,Answer,Note\n1,日本の首都は？,東京,都道府県ではなく都\n2,1+1は？,2,\n');
  assert.deepEqual(rows, [
    { no: '1', question: '日本の首都は？', answer: '東京', note: '都道府県ではなく都' },
    { no: '2', question: '1+1は？', answer: '2', note: '' },
  ]);
});

test('問題集の8列を読み、備考を1つにまとめる', () => {
  const csv = [
    'No,問題文,解答,英語など,別解,もう1回,誤答,補足',
    '7,問題A,解答A,Answer A,"別解1\n別解2",もう1回A,誤答A,補足A',
    '8,問題B,解答B,,,,,',
  ].join('\r\n');
  assert.deepEqual(parseQuestionsText(csv), [
    {
      no: '7',
      question: '問題A',
      answer: '解答A',
      note: 'Answer A\n○：別解1\n○：別解2\n△：もう1回A\n×：誤答A\n補足A',
    },
    { no: '8', question: '問題B', answer: '解答B', note: '' },
  ]);
});

test('問題文と解答の2列だけでも読め、No は並び順で振る', () => {
  assert.deepEqual(parseQuestionsText('問題文,解答\n問題A,解答A\n問題B,解答B\n'), [
    { no: '1', question: '問題A', answer: '解答A', note: '' },
    { no: '2', question: '問題B', answer: '解答B', note: '' },
  ]);
});

test('BOM と列名の前後の空白、使わない列（ページ）があっても読む', () => {
  const rows = parseQuestionsText('\uFEFFNo, 問題文 ,解答,ページ,補足\n1,問題A,解答A,3,補足A\n');
  assert.deepEqual(rows, [{ no: '1', question: '問題A', answer: '解答A', note: '補足A' }]);
});

test('列数が合わない行も読む（足りない列は空欄、余りは捨てる）', () => {
  const rows = parseQuestionsText('No,問題文,解答,英語など,別解\n1,問題A,解答A\n2,問題B,解答B,English,別解B,余り\n');
  assert.deepEqual(rows, [
    { no: '1', question: '問題A', answer: '解答A', note: '' },
    { no: '2', question: '問題B', answer: '解答B', note: 'English\n○：別解B' },
  ]);
});

test('問題文か解答の列が無ければ、足りない列の名前を伝える', () => {
  assert.throws(() => parseQuestionsText('No,問題文,補足\n1,問題A,補足A\n'), /「解答」の列が見つかりません/);
  assert.throws(() => parseQuestionsText('No,Answer,Note\n1,東京,\n'), /「問題文」の列が見つかりません/);
});

test('データの行が無ければエラーにする', () => {
  assert.throws(() => parseQuestionsText('No,問題文,解答\n'), /有効な問題データ/);
});
