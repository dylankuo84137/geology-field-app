import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isTransient, planGo, planPop } from '../js/trail.js';

const e = (name, params = {}) => ({ name, params });
const names = (trail) => trail.map((x) => x.name);

test('isTransient：quiz 是；card 非回顧是；card 回顧不是；其餘畫面都不是', () => {
  assert.equal(isTransient(e('quiz', { stopId: 1 })), true);
  assert.equal(isTransient(e('card', { stopId: 1 })), true);
  assert.equal(isTransient(e('card', { stopId: 1, review: false })), true);
  assert.equal(isTransient(e('card', { stopId: 1, review: true })), false);
  for (const name of ['seek', 'backpack', 'story', 'preflight', 'help']) {
    assert.equal(isTransient(e(name)), false, name);
  }
});

test('planGo：空 trail → replace、新 trail 只有該 entry', () => {
  const plan = planGo([], e('preflight'));
  assert.equal(plan.action, 'replace');
  assert.deepEqual(names(plan.trail), ['preflight']);
  assert.equal(plan.steps, 0);
});

test('planGo：一般前進 → push', () => {
  const plan = planGo([e('preflight')], e('seek'));
  assert.equal(plan.action, 'push');
  assert.deepEqual(names(plan.trail), ['preflight', 'seek']);
  assert.equal(plan.steps, 0);
});

test('planGo：回到已走過的畫面 → unwind，退到那一層', () => {
  let plan = planGo([e('preflight'), e('seek'), e('backpack')], e('seek'));
  assert.equal(plan.action, 'unwind');
  assert.equal(plan.steps, 1);
  assert.deepEqual(names(plan.trail), ['preflight', 'seek']);

  plan = planGo([e('preflight'), e('seek'), e('backpack'), e('card', { stopId: 1, review: true })], e('preflight'));
  assert.equal(plan.action, 'unwind');
  assert.equal(plan.steps, 3);
  assert.deepEqual(names(plan.trail), ['preflight']);
});

test('planGo：unwind 時用新的 params 取代舊的', () => {
  const plan = planGo([e('preflight'), e('story', { from: 'backpack' }), e('backpack')], e('story', { from: 'seek' }));
  assert.equal(plan.action, 'unwind');
  assert.equal(plan.trail.at(-1).params.from, 'seek');
});

test('planGo：去的就是目前畫面 → replace（steps 0）', () => {
  const plan = planGo([e('preflight'), e('seek')], e('seek'));
  assert.equal(plan.action, 'replace');
  assert.equal(plan.steps, 0);
  assert.deepEqual(names(plan.trail), ['preflight', 'seek']);
});

test('planGo：暫時畫面不留痕跡（quiz → card 取代；card → seek 退回 seek）', () => {
  let plan = planGo([e('preflight'), e('seek'), e('quiz', { stopId: 1 })], e('card', { stopId: 1 }));
  assert.equal(plan.action, 'replace');
  assert.deepEqual(names(plan.trail), ['preflight', 'seek', 'card']);

  plan = planGo(plan.trail, e('seek'));
  assert.equal(plan.action, 'unwind');
  assert.equal(plan.steps, 1);
  assert.deepEqual(names(plan.trail), ['preflight', 'seek']);
});

test('planGo：quiz／card（非回顧）不會 unwind 去舊的同名 entry', () => {
  const plan = planGo([e('preflight'), e('seek'), e('quiz', { stopId: 1 })], e('quiz', { stopId: 1 }));
  assert.equal(plan.action, 'replace');
  assert.deepEqual(names(plan.trail), ['preflight', 'seek', 'quiz']);
});

test('planGo：card 回顧可以 unwind 回背包', () => {
  const trail = [e('preflight'), e('seek'), e('backpack'), e('card', { stopId: 1, review: true })];
  const plan = planGo(trail, e('backpack'));
  assert.equal(plan.action, 'unwind');
  assert.equal(plan.steps, 1);
  assert.deepEqual(names(plan.trail), ['preflight', 'seek', 'backpack']);
});

test('planGo：opts.replace 強制取代最後一個', () => {
  const plan = planGo([e('preflight'), e('seek')], e('story'), { replace: true });
  assert.equal(plan.action, 'replace');
  assert.equal(plan.steps, 0);
  assert.deepEqual(names(plan.trail), ['preflight', 'story']);
});

test('planGo：不改動傳入的 trail', () => {
  const trail = [e('preflight'), e('seek'), e('backpack')];
  const copy = structuredClone(trail);
  planGo(trail, e('seek'));
  planGo(trail, e('story'), { replace: true });
  planGo(trail, e('help'));
  assert.deepEqual(trail, copy);
});

test('planPop：n 在範圍內 → show；n 超出 → jump 且 delta 為負；state 無效 → ignore', () => {
  const trail = [e('preflight'), e('seek'), e('backpack')];
  assert.deepEqual(planPop(trail, { n: 1 }), { action: 'show', index: 1 });
  assert.deepEqual(planPop(trail, { n: 0 }), { action: 'show', index: 0 });
  assert.deepEqual(planPop(trail, { n: 2 }), { action: 'show', index: 2 });
  assert.deepEqual(planPop(trail, { n: 4 }), { action: 'jump', delta: -2 });
  assert.deepEqual(planPop(trail, null), { action: 'ignore' });
  assert.deepEqual(planPop(trail, {}), { action: 'ignore' });
  assert.deepEqual(planPop(trail, { n: -1 }), { action: 'ignore' });
  assert.deepEqual(planPop(trail, { n: 1.5 }), { action: 'ignore' });
});
