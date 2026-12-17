import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  createProgress, collect, isComplete,
  loadProgress, saveProgress, resetProgress, STORAGE_KEY,
} from '../js/progress.js';

const data = JSON.parse(
  readFileSync(new URL('../data/stops.json', import.meta.url), 'utf8')
);
const stops = data.stops;
assert.equal(stops.length, 20);

const collectAll = (n) => {
  let p = createProgress();
  for (let i = 1; i <= n; i++) p = collect(p, i, stops);
  return p;
};

// 假 storage：只有 getItem/setItem/removeItem
const fakeStorage = (initial = {}) => {
  const m = new Map(Object.entries(initial));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
    _m: m,
  };
};

test('新進度：還沒收任何寶物、尚未完成', () => {
  const p = createProgress();
  assert.deepEqual(p, { version: 1, collected: [] });
  assert.equal(isComplete(p, stops), false);
});

test('collect(p,1) 後 collected 是 [1]、尚未完成', () => {
  const p = collect(createProgress(), 1, stops);
  assert.deepEqual(p.collected, [1]);
  assert.equal(isComplete(p, stops), false);
});

test('亂序收：先收 7 再收 1 都接受，順序照收到的先後', () => {
  const p = collect(collect(createProgress(), 7, stops), 1, stops);
  assert.deepEqual(p.collected, [7, 1]);
});

test('不存在的編號（0、21、"3"）原樣回傳同一個物件', () => {
  const p = createProgress();
  for (const bad of [0, 21, '3']) assert.equal(collect(p, bad, stops), p);
});

test('重複 collect 同一 id 只領一張（冪等）', () => {
  const p1 = collect(createProgress(), 1, stops);
  const again = collect(p1, 1, stops);
  assert.equal(again, p1);
  assert.deepEqual(again.collected, [1]);
  const p2 = collect(collect(p1, 2, stops), 2, stops);
  assert.deepEqual(p2.collected, [1, 2]);
});

test('collect 不改動傳入物件，且回傳新物件', () => {
  const p = createProgress();
  Object.freeze(p); Object.freeze(p.collected);
  const next = collect(p, 1, stops);
  assert.notEqual(next, p);
  assert.deepEqual(p.collected, []);
  assert.deepEqual(next.collected, [1]);
});

test('領完 20 張：isComplete true、第 21 張被拒（不存在）', () => {
  const p = collectAll(20);
  assert.equal(p.collected.length, 20);
  assert.equal(isComplete(p, stops), true);
  assert.equal(collect(p, 21, stops), p);
});

test('領 19 張還沒完成', () => {
  const p = collectAll(19);
  assert.equal(isComplete(p, stops), false);
});

test('存後讀回相同', () => {
  const s = fakeStorage();
  const p = collectAll(7);
  assert.equal(saveProgress(s, p), true);
  assert.ok(s._m.has(STORAGE_KEY));
  assert.equal(STORAGE_KEY, 'geo-field-progress-v1');
  const r = loadProgress(s, stops);
  assert.equal(r.status, 'ok');
  assert.deepEqual(r.progress, p);
});

test('storage 空的 → fresh 新進度', () => {
  const r = loadProgress(fakeStorage(), stops);
  assert.equal(r.status, 'fresh');
  assert.deepEqual(r.progress, createProgress());
});

test('壞 JSON／version 錯／collected 不合法 → corrupt 且回新進度', () => {
  const bad = [
    '{not json',
    'null',
    '[]',
    '"x"',
    JSON.stringify({ version: 2, collected: [1] }),
    JSON.stringify({ collected: [1] }),
    JSON.stringify({ version: 1 }),
    JSON.stringify({ version: 1, collected: 'abc' }),
    JSON.stringify({ version: 1, collected: [1, 1] }),
    JSON.stringify({ version: 1, collected: [1, 99] }),
    JSON.stringify({ version: 1, collected: ['1'] }),
    JSON.stringify({ version: 1, collected: [1.5] }),
    JSON.stringify({ version: 1, collected: [0] }),
    JSON.stringify({ version: 1, collected: [null] }),
  ];
  for (const raw of bad) {
    const r = loadProgress(fakeStorage({ [STORAGE_KEY]: raw }), stops);
    assert.equal(r.status, 'corrupt', raw);
    assert.deepEqual(r.progress, createProgress(), raw);
  }
});

test('storage 為 null → unavailable，不丟錯', () => {
  const r = loadProgress(null, stops);
  assert.equal(r.status, 'unavailable');
  assert.deepEqual(r.progress, createProgress());
  assert.equal(saveProgress(null, createProgress()), false);
  assert.doesNotThrow(() => resetProgress(null));
});

test('getItem 丟例外 → unavailable，不丟錯', () => {
  const s = { getItem() { throw new Error('denied'); }, setItem() {}, removeItem() {} };
  const r = loadProgress(s, stops);
  assert.equal(r.status, 'unavailable');
  assert.deepEqual(r.progress, createProgress());
});

test('setItem 丟例外 → saveProgress 回 false，不丟錯', () => {
  const s = { getItem: () => null, setItem() { throw new Error('quota'); }, removeItem() {} };
  assert.equal(saveProgress(s, createProgress()), false);
});

test('resetProgress 清掉儲存，removeItem 丟例外也不丟錯', () => {
  const s = fakeStorage();
  saveProgress(s, collectAll(3));
  resetProgress(s);
  assert.equal(loadProgress(s, stops).status, 'fresh');
  const boom = { getItem: () => null, setItem() {}, removeItem() { throw new Error('x'); } };
  assert.doesNotThrow(() => resetProgress(boom));
});

test('collected 超過 20 張的存檔視為 corrupt', () => {
  const over = { version: 1, collected: Array.from({ length: 21 }, (_, i) => i + 1) };
  const r = loadProgress(fakeStorage({ [STORAGE_KEY]: JSON.stringify(over) }), stops);
  assert.equal(r.status, 'corrupt');
  const ok20 = { version: 1, collected: Array.from({ length: 20 }, (_, i) => i + 1) };
  assert.equal(loadProgress(fakeStorage({ [STORAGE_KEY]: JSON.stringify(ok20) }), stops).status, 'ok');
});

test('舊格式存檔 [1,2,3] 讀成 ok（學生手機上的舊進度）', () => {
  const s = fakeStorage({ [STORAGE_KEY]: JSON.stringify({ version: 1, collected: [1, 2, 3] }) });
  assert.deepEqual(loadProgress(s, stops), { progress: { version: 1, collected: [1, 2, 3] }, status: 'ok' });
});

test('亂序存檔 [7,1,3] 讀成 ok；重複 [1,1] 或不存在的編號 [1,99] → corrupt', () => {
  const load = (c) => loadProgress(fakeStorage({ [STORAGE_KEY]: JSON.stringify({ version: 1, collected: c }) }), stops);
  assert.equal(load([7, 1, 3]).status, 'ok');
  assert.equal(load([1, 1]).status, 'corrupt');
  assert.equal(load([1, 99]).status, 'corrupt');
});

test('isComplete：亂序收齊所有寶物為 true，少一個為 false', () => {
  const ids = stops.map((s) => s.id).reverse();
  let p = createProgress();
  for (const id of ids.slice(0, -1)) p = collect(p, id, stops);
  assert.equal(isComplete(p, stops), false);
  p = collect(p, ids[ids.length - 1], stops);
  assert.equal(isComplete(p, stops), true);
});

test('寶物總數跟著資料走：只有 3 個寶物時收 3 個即完成，第 4 個被拒', () => {
  const three = stops.slice(0, 3);
  let p = createProgress();
  for (const id of [3, 1, 2]) p = collect(p, id, three);
  assert.equal(isComplete(p, three), true);
  assert.equal(collect(p, 4, three), p);
  const over = { version: 1, collected: [1, 2, 3, 4] };
  assert.equal(loadProgress(fakeStorage({ [STORAGE_KEY]: JSON.stringify(over) }), three).status, 'corrupt');
});
