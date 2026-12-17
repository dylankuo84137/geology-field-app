import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildOptions, isCorrect, imageSrc } from '../js/quiz.js';

const data = JSON.parse(
  readFileSync(new URL('../data/stops.json', import.meta.url), 'utf8')
);
const stop = data.stops[0];
assert.equal(stop.distractors.length, 2);

// 可重現的假 rng：依序回傳給定數列（循環）
const seq = (...xs) => { let i = 0; return () => xs[i++ % xs.length]; };

test('長度恆為 3、恰好 1 個 correct、照片互不相同（所有 20 個 stop）', () => {
  for (const s of data.stops) {
    for (const rng of [seq(0), seq(0.99), seq(0.3, 0.6), Math.random]) {
      const opts = buildOptions(s, rng);
      assert.equal(opts.length, 3);
      assert.equal(opts.filter((o) => o.correct).length, 1);
      assert.equal(new Set(opts.map((o) => o.photo)).size, 3);
      assert.deepEqual(
        opts.map((o) => o.photo).sort(),
        [s.photo, ...s.distractors].sort()
      );
      assert.equal(opts.find((o) => o.correct).photo, s.photo);
    }
  }
});

test('固定 rng 結果可重現，且順序符合 Fisher-Yates', () => {
  const a = buildOptions(stop, seq(0.1, 0.9));
  const b = buildOptions(stop, seq(0.1, 0.9));
  assert.deepEqual(a, b);
  // 初始 [correct, d1, d2]；i=2: j=floor(0.1*3)=0 → [d2, d1, correct]；
  // i=1: j=floor(0.9*2)=1 → 不變
  assert.deepEqual(a.map((o) => o.photo), [stop.distractors[1], stop.distractors[0], stop.photo]);
});

test('不同 rng 可得到不同順序', () => {
  const orders = new Set();
  for (const rng of [seq(0), seq(0.99), seq(0.5, 0.1), seq(0.1, 0.9), seq(0.9, 0.1), seq(0.4, 0.8)]) {
    orders.add(buildOptions(stop, rng).map((o) => o.photo).join('|'));
  }
  assert.ok(orders.size >= 3, `只得到 ${orders.size} 種順序`);
  // rng 全 0.99 與全 0 的順序必須不同
  assert.notDeepEqual(buildOptions(stop, seq(0)), buildOptions(stop, seq(0.99)));
});

test('預設 rng（Math.random）所有 6 種排列都有機會出現', () => {
  const seen = new Set();
  for (let i = 0; i < 300; i++) seen.add(buildOptions(stop).map((o) => o.photo).join('|'));
  assert.equal(seen.size, 6);
});

test('不改動傳入的 stop', () => {
  const frozen = JSON.parse(JSON.stringify(stop));
  Object.freeze(frozen); Object.freeze(frozen.distractors);
  const before = JSON.stringify(frozen);
  buildOptions(frozen, seq(0.2, 0.7));
  assert.equal(JSON.stringify(frozen), before);
});

test('isCorrect：正確照片 true、干擾照片與其他 false', () => {
  assert.equal(isCorrect(stop, stop.photo), true);
  for (const d of stop.distractors) assert.equal(isCorrect(stop, d), false);
  assert.equal(isCorrect(stop, 'nope.jpg'), false);
  assert.equal(isCorrect(stop, undefined), false);
});

test('imageSrc：單純檔名 -> images/<檔名>；路徑、網址、磁碟代號、隱藏檔、非字串一律回 null', () => {
  assert.equal(imageSrc('stop-01.jpg'), 'images/stop-01.jpg');
  for (const bad of ['', '../x.jpg', 'a/b.jpg', 'a\\b.jpg', 'https://evil.example/x.jpg', 'C:x.jpg', '.hidden', '..', null, undefined, 3, {}]) {
    assert.equal(imageSrc(bad), null, String(bad));
  }
});
