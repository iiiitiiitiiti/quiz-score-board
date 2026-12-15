import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BUTTON_COLORS, BUTTON_SHAPES, DEFAULT_LOOK, colorOf, sanitizeLook } from '../src/phone/buttonLook.js';

test('保存が無い・壊れているときは既定に戻す', () => {
  for (const bad of [null, undefined, 'x', 3, [], {}]) {
    assert.deepEqual(sanitizeLook(bad), DEFAULT_LOOK);
  }
});

test('知らない形・色は既定に戻し、知っている値は残す', () => {
  assert.deepEqual(sanitizeLook({ shape: 'star', color: 'brown', anywhere: 'yes' }), DEFAULT_LOOK);
  assert.deepEqual(sanitizeLook({ shape: 'key', color: 'sky', anywhere: true }), { shape: 'key', color: 'sky', anywhere: true });
});

test('どの形・色も選べて、色は状態の色（1番の緑・2番目以降の紺・押した瞬間の黄）と同じにならない', () => {
  for (const sh of BUTTON_SHAPES) assert.equal(sanitizeLook({ shape: sh.id }).shape, sh.id);
  const stateColors = ['#059669', '#426579', '#fde68a', '#e2e8f0'];
  for (const c of BUTTON_COLORS) {
    assert.equal(colorOf({ color: c.id }), c);
    assert.ok(!stateColors.includes(c.face.toLowerCase()));
  }
});
