import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProgress, collect } from '../js/progress.js';
import { storyUpTo } from '../js/story.js';

// 手工 fixture：3 個地點（8、6、6 張卡，共 20）。真實 stops.json 的故事文字仍是空的。
const siteOf = (id) => (id <= 8 ? 's1' : id <= 14 ? 's2' : 's3');
const stops = Array.from({ length: 20 }, (_, i) => ({
  id: i + 1,
  siteId: siteOf(i + 1),
  studentName: `尋寶 ${i + 1}`,
  storyFragment: `片段${i + 1}`,
}));
const data = {
  story: { opening: '開場白', ending: '終章' },
  sites: [
    { id: 's1', name: '地點一', chapter: '章一', completeText: '收齊一' },
    { id: 's2', name: '地點二', chapter: '章二', completeText: '收齊二' },
    { id: 's3', name: '地點三', chapter: '章三' }, // 沒有 completeText：收齊也不多一段
  ],
  stops,
};
const collectN = (n, p = createProgress()) => {
  for (let i = p.collected.length + 1; i <= n; i++) p = collect(p, i, stops);
  return p;
};
const collectIds = (ids, p = createProgress()) => {
  for (const id of ids) p = collect(p, id, stops);
  return p;
};
const texts = (items) => items.map((x) => x.text);

test('新進度只有開場與第 1 地點章節', () => {
  const items = storyUpTo(createProgress(), data);
  assert.deepEqual(texts(items), ['開場白', '章一']);
  assert.equal(items[0].title, '開場');
  assert.equal(items[1].title, '地點一');
});

test('領到第 1 地點中途：章節仍是第 1 地點，片段依序出現', () => {
  const items = storyUpTo(collectN(3), data);
  assert.deepEqual(texts(items), ['開場白', '章一', '片段1', '片段2', '片段3']);
  assert.equal(items[2].title, '尋寶 1');
});

test('領完第 1 地點 8 張卡、沒有目標：只有第 1 地點（章節、8 個片段、收齊句），不出現第 2 地點章節', () => {
  const t7 = texts(storyUpTo(collectN(7), data));
  assert.ok(t7.includes('章一'));
  assert.ok(!t7.includes('章二'));
  assert.ok(!t7.includes('收齊一'));
  const t8 = texts(storyUpTo(collectN(8), data));
  assert.deepEqual(t8, ['開場白', '章一', ...Array.from({ length: 8 }, (_, i) => `片段${i + 1}`), '收齊一']);
});

test('未領完 20 張不含 ending', () => {
  for (const n of [0, 1, 8, 14, 19]) {
    assert.ok(!texts(storyUpTo(collectN(n), data)).includes('終章'), `n=${n}`);
  }
});

test('領完 20 張：開場、三站章節各一次依序、20 片段齊全、收齊句、終章在最後', () => {
  const items = storyUpTo(collectN(20), data);
  const t = texts(items);
  assert.equal(t[0], '開場白');
  assert.equal(t[t.length - 1], '終章');
  assert.equal(items[items.length - 1].title, '終章');
  const chapters = t.filter((x) => x.startsWith('章'));
  assert.deepEqual(chapters, ['章一', '章二', '章三']);
  assert.ok(t.indexOf('章一') < t.indexOf('章二') && t.indexOf('章二') < t.indexOf('章三'));
  for (let i = 1; i <= 20; i++) assert.ok(t.includes(`片段${i}`));
  assert.ok(t.includes('收齊一') && t.includes('收齊二'));
});

test('亂序收 s1 的 3、1 → 片段依 id 排成 片段1、片段3', () => {
  const t = texts(storyUpTo(collectIds([3, 1]), data));
  assert.deepEqual(t, ['開場白', '章一', '片段1', '片段3']);
});

test('跨站：s1 收 1、s2 收 9 → 章一、片段1、章二、片段9', () => {
  const items = storyUpTo(collectIds([1, 9]), data);
  assert.deepEqual(texts(items), ['開場白', '章一', '片段1', '章二', '片段9']);
  assert.deepEqual(items.map((x) => x.title), ['開場', '地點一', '尋寶 1', '地點二', '尋寶 9']);
});

test('s1 收齊才出現 s1 的 completeText，少一個不出現', () => {
  const almost = storyUpTo(collectIds([8, 7, 6, 5, 4, 3, 2]), data);
  assert.ok(!texts(almost).includes('收齊一'));
  const full = storyUpTo(collectIds([8, 7, 6, 5, 4, 3, 2, 1]), data);
  const t = texts(full);
  assert.equal(t[t.length - 1], '收齊一', '收齊句在該站最後一個片段之後');
  assert.equal(full[full.length - 1].title, '地點一收齊');
});

test('targetStop 在 s2、什麼都沒收 → 開場、章二', () => {
  const t = texts(storyUpTo(createProgress(), data, stops[9]));
  assert.deepEqual(t, ['開場白', '章二']);
});

test('targetStop 所在的站與已收過的站都顯示，依 sites 順序', () => {
  const t = texts(storyUpTo(collectIds([15]), data, stops[1]));
  assert.deepEqual(t, ['開場白', '章一', '章三', '片段15']);
});

test('沒有 completeText 的站收齊：不多一段', () => {
  const t = texts(storyUpTo(collectIds([15, 16, 17, 18, 19, 20]), data));
  assert.deepEqual(t.filter((x) => x.startsWith('收齊')), []);
  assert.ok(t.includes('片段20'));
});

test('空字串項目略過（含只有空白）', () => {
  const sparse = {
    story: { opening: '', ending: '終章' },
    sites: [
      { id: 's1', name: '地點一', chapter: '' },
      { id: 's2', name: '地點二', chapter: '章二' },
      { id: 's3', name: '地點三', chapter: '章三' },
    ],
    stops: stops.map((s) => (s.id === 2 ? { ...s, storyFragment: '   ' } : s.id === 3 ? { ...s, storyFragment: '' } : s)),
  };
  const t = texts(storyUpTo(collectN(4), sparse));
  assert.deepEqual(t, ['片段1', '片段4']);
  for (const x of storyUpTo(collectN(20), sparse)) assert.ok(x.text.trim() !== '');
});

test('不改動傳入的 progress 與 data', () => {
  const p = collectN(5);
  const snap = JSON.stringify([p, data]);
  storyUpTo(p, data);
  assert.equal(JSON.stringify([p, data]), snap);
});
