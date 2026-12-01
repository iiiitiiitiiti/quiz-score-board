import test from 'node:test';
import assert from 'node:assert/strict';
import { pickFontFaces } from '../src/lib/screenshot.js';

const face = (range) => `@font-face {\n  font-family: 'Noto Sans JP';\n  src: url(https://example.com/a.woff2);\n${range ? `  unicode-range: ${range};\n` : ''}}`;

test('画面の文字を含む分割だけを選ぶ', () => {
  const kana = face('U+3040-309F, U+30FB');
  const latin = face('U+0-7F');
  assert.deepEqual(pickFontFaces(`${kana}\n${latin}`, 'あ'), [kana]);
  assert.deepEqual(pickFontFaces(`${kana}\n${latin}`, 'A・'), [kana, latin]);
});

test('ワイルドカードと BMP 外の文字も範囲で判定する', () => {
  assert.equal(pickFontFaces(face('U+4??'), 'Ѐ').length, 1);
  assert.equal(pickFontFaces(face('U+1f389'), '🎉').length, 1);
});

test('unicode-range が無ければ必ず選び、@font-face が無ければ空', () => {
  assert.equal(pickFontFaces(face(''), 'あ').length, 1);
  assert.deepEqual(pickFontFaces('', 'あ'), []);
});
