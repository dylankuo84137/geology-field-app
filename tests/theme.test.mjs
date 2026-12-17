import { test } from 'node:test';
import assert from 'node:assert/strict';
import { siteColor } from '../js/ui/theme.js';

test('siteColor：五個地點各有固定顏色', () => {
  assert.equal(siteColor('beiguan'), '#e3a92f');
  assert.equal(siteColor('jiebiao'), '#e8603a');
  assert.equal(siteColor('laila'), '#5fd6b3');
  assert.equal(siteColor('maoao'), '#8fb8ff');
  assert.equal(siteColor('longdong'), '#d9a3ff');
});

test('siteColor：未知或亂給的 id 回黃銅，不丟錯', () => {
  for (const bad of ['', 'nope', undefined, null, 5, '__proto__', 'constructor']) {
    assert.equal(siteColor(bad), '#e3a92f', String(bad));
  }
});
