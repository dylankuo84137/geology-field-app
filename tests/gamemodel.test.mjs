import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { strataModel, routeModel, legFraction, isSiteComplete } from '../js/gamemodel.js';

const data = JSON.parse(readFileSync(new URL('../data/stops.json', import.meta.url), 'utf8'));
const prog = (n) => ({ version: 1, collected: Array.from({ length: n }, (_, i) => i + 1) });

// ---------- strataModel ----------
test('strataModel：真實資料依地點分段，總數為 8、4、3、2、3', () => {
  const segs = strataModel(data, prog(0));
  assert.deepEqual(segs.map((s) => s.total), [8, 4, 3, 2, 3]);
  assert.deepEqual(segs.map((s) => s.siteId), data.sites.map((s) => s.id));
  assert.deepEqual(segs.map((s) => s.name), data.sites.map((s) => s.name));
});

test('strataModel：領 3 張時第一段 3、其餘 0；領 9 張時第一段 8、第二段 1', () => {
  assert.deepEqual(strataModel(data, prog(3)).map((s) => s.collected), [3, 0, 0, 0, 0]);
  assert.deepEqual(strataModel(data, prog(9)).map((s) => s.collected), [8, 1, 0, 0, 0]);
  assert.deepEqual(strataModel(data, prog(20)).map((s) => s.collected), [8, 4, 3, 2, 3]);
});

test('strataModel：total 為 0 的地點略過；定點的 siteId 不存在時不計入、不丟錯', () => {
  const small = {
    sites: [{ id: 'a', name: 'A 地' }, { id: 'empty', name: '空地點' }, { id: 'b', name: 'B 地' }],
    stops: [
      { id: 1, siteId: 'a' },
      { id: 2, siteId: 'ghost' },
      { id: 3, siteId: 'b' },
    ],
  };
  const segs = strataModel(small, prog(3));
  assert.deepEqual(segs.map((s) => s.siteId), ['a', 'b']);
  assert.deepEqual(segs.map((s) => s.total), [1, 1]);
  assert.deepEqual(segs.map((s) => s.collected), [1, 1]);
});

// ---------- routeModel ----------
const states = (m) => m.nodes.map((n) => n.state);
const stopOf = (id) => data.stops.find((s) => s.id === id);
const ids = (list) => ({ version: 1, collected: list });

test('routeModel：空進度、目標尋寶 1 → 第一個地點 next、其餘 todo', () => {
  const m = routeModel(data, prog(0), stopOf(1));
  assert.deepEqual(states(m), ['next', 'todo', 'todo', 'todo', 'todo']);
  assert.equal(m.currentSiteId, data.sites[0].id);
  assert.deepEqual(m.nodes.map((n) => n.name), data.sites.map((s) => s.name));
});

test('routeModel：領完北關 8 張、目標尋寶 9 → 北關 done、界標 next', () => {
  const m = routeModel(data, prog(8), stopOf(9));
  assert.deepEqual(states(m), ['done', 'next', 'todo', 'todo', 'todo']);
  assert.equal(m.currentSiteId, 'jiebiao');
});

test('routeModel：北關收 1–7、目標尋寶 9 → 北關 todo（還沒收齊）、界標 next', () => {
  const m = routeModel(data, prog(7), stopOf(9));
  assert.deepEqual(states(m), ['todo', 'next', 'todo', 'todo', 'todo']);
  assert.equal(m.currentSiteId, 'jiebiao');
});

test('routeModel：next 跟著目標走，不看編號順序（只收 3、目標尋寶 13 → 萊萊 next）', () => {
  const m = routeModel(data, ids([3]), stopOf(13));
  assert.deepEqual(states(m), ['todo', 'todo', 'next', 'todo', 'todo']);
  assert.equal(m.currentSiteId, 'laila');
});

test('routeModel：目標所在的站已全收（不該發生）→ 照舊 done，不標 next', () => {
  const m = routeModel(data, prog(8), stopOf(1));
  assert.deepEqual(states(m), ['done', 'todo', 'todo', 'todo', 'todo']);
  assert.equal(m.currentSiteId, 'beiguan');
});

test('routeModel：目標為 null → currentSiteId 為 null、沒有 next；領滿 20 張全是 done', () => {
  const none = routeModel(data, prog(3), null);
  assert.deepEqual(states(none), ['todo', 'todo', 'todo', 'todo', 'todo']);
  assert.equal(none.currentSiteId, null);
  const all = routeModel(data, prog(20), null);
  assert.deepEqual(states(all), ['done', 'done', 'done', 'done', 'done']);
  assert.equal(all.currentSiteId, null);
});

test('routeModel：目標的 siteId 不在 sites 內 → currentSiteId 為 null、不丟錯', () => {
  const m = routeModel(data, prog(0), { id: 99, siteId: 'ghost' });
  assert.equal(m.currentSiteId, null);
  assert.deepEqual(states(m), ['todo', 'todo', 'todo', 'todo', 'todo']);
});

// ---------- legFraction ----------
const M = 111194.93; // 與 js/geo.js 的地球半徑一致
const at = (meters) => ({ lat: 23 + meters / M, lng: 121 });

test('legFraction：距目標約 250 公尺、兩點相距約 1000 公尺 → 約 0.75', () => {
  const r = legFraction(at(0), at(1000), at(750));
  assert.ok(Math.abs(r - 0.75) < 0.01, String(r));
});

test('legFraction：定位比起點還遠 → 0；剛好在目標 → 1；超過目標很遠 → 0（夾住，不是負數）', () => {
  assert.equal(legFraction(at(0), at(1000), at(-5000)), 0);
  assert.equal(legFraction(at(0), at(1000), at(1000)), 1);
  assert.equal(legFraction(at(0), at(1000), at(9000)), 0);
});

test('legFraction：from 或 fix 為 null、兩點重合、座標是 NaN → null', () => {
  assert.equal(legFraction(null, at(1000), at(500)), null);
  assert.equal(legFraction(at(0), at(1000), null), null);
  assert.equal(legFraction(at(0), at(0), at(5)), null);
  assert.equal(legFraction(at(0), at(1000), { lat: NaN, lng: 121 }), null);
});

// ---------- isSiteComplete ----------
test('isSiteComplete：真實資料收 1–8 → 北關 true；收 1–7 → false；與收的順序無關', () => {
  assert.equal(isSiteComplete(data, prog(8), 'beiguan'), true);
  assert.equal(isSiteComplete(data, prog(7), 'beiguan'), false);
  assert.equal(isSiteComplete(data, { version: 1, collected: [8, 6, 4, 2, 1, 3, 5, 7] }, 'beiguan'), true);
  assert.equal(isSiteComplete(data, prog(8), 'jiebiao'), false);
});

test('isSiteComplete：沒有寶物的站或不存在的站 → false（空站不算收齊）', () => {
  assert.equal(isSiteComplete(data, prog(20), 'nowhere'), false);
  const emptySite = { sites: [{ id: 'x', name: 'X' }], stops: [] };
  assert.equal(isSiteComplete(emptySite, { version: 1, collected: [] }, 'x'), false);
});
