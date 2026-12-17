import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseSim, createSimGeolocation, createSimCompass, createMemoryStorage } from '../js/sim.js';
import { haversineMeters, bearingDegrees } from '../js/geo.js';
import { loadProgress, saveProgress, resetProgress, STORAGE_KEY } from '../js/progress.js';

const data = JSON.parse(readFileSync(new URL('../data/stops.json', import.meta.url), 'utf8'));
const stops = data.stops;
const stop = (id) => stops.find((s) => s.id === id);
const tick = () => new Promise((resolve) => setTimeout(resolve, 5));
const hasChinese = (s) => /[一-鿿]/.test(s);

test('parseSim：沒有 gps 參數 → null（含只有 got、空字串、其他參數）', () => {
  assert.equal(parseSim('', stops), null);
  assert.equal(parseSim('?got=1-3', stops), null);
  assert.equal(parseSim('?heading=0&acc=10&start=seek&dist=30', stops), null);
});

test('parseSim：gps=緯度,經度 → 站在該座標，精度預設 5，其餘預設值', () => {
  const sim = parseSim('?gps=24.9,121.8', stops);
  assert.deepEqual(sim, {
    fix: { lat: 24.9, lng: 121.8, accuracy: 5 },
    heading: null,
    collected: [],
    start: 'preflight',
    warnings: [],
  });
});

test('parseSim：gps=stop:5 → 站在尋寶 5 的座標上', () => {
  const sim = parseSim('?gps=stop:5', stops);
  assert.deepEqual(sim.fix, { lat: stop(5).lat, lng: stop(5).lng, accuracy: 5 });
  assert.deepEqual(sim.warnings, []);
});

test('parseSim：gps=stop:5&dist=30&dir=90 → 與尋寶 5 相距約 30 公尺、在它的東邊', () => {
  const sim = parseSim('?gps=stop:5&dist=30&dir=90', stops);
  const d = haversineMeters(stop(5), sim.fix);
  assert.ok(Math.abs(d - 30) <= 0.5, `實得 ${d}`);
  assert.ok(Math.abs(bearingDegrees(stop(5), sim.fix) - 90) <= 0.5);
  assert.deepEqual(sim.warnings, []);
});

test('parseSim：dir 預設 0（往北）', () => {
  const sim = parseSim('?gps=stop:5&dist=30', stops);
  assert.ok(Math.abs(haversineMeters(stop(5), sim.fix) - 30) <= 0.5);
  const b = bearingDegrees(stop(5), sim.fix);
  assert.ok(Math.min(b, 360 - b) <= 0.5, `方位 ${b}`);
});

test('parseSim：dist／dir 只配 stop:N；配座標或亂填 → 忽略並警告', () => {
  const sim = parseSim('?gps=24.9,121.8&dist=30&dir=90', stops);
  assert.deepEqual(sim.fix, { lat: 24.9, lng: 121.8, accuracy: 5 });
  assert.equal(sim.warnings.length, 2);
  const bad = parseSim('?gps=stop:5&dist=abc&dir=x', stops);
  assert.deepEqual(bad.fix, { lat: stop(5).lat, lng: stop(5).lng, accuracy: 5 });
  assert.equal(bad.warnings.length, 2);
  for (const w of [...sim.warnings, ...bad.warnings]) assert.ok(hasChinese(w), w);
});

test('parseSim：acc 預設 5、可指定；無效 → 預設值加警告', () => {
  assert.equal(parseSim('?gps=stop:5&acc=40', stops).fix.accuracy, 40);
  const bad = parseSim('?gps=stop:5&acc=-3', stops);
  assert.equal(bad.fix.accuracy, 5);
  assert.equal(bad.warnings.length, 1);
  assert.ok(bad.warnings[0].includes('acc'));
});

test('parseSim：heading 正規化到 [0,360)；沒給 → null；無效 → null 加警告', () => {
  assert.equal(parseSim('?gps=stop:5&heading=0', stops).heading, 0);
  assert.equal(parseSim('?gps=stop:5&heading=370', stops).heading, 10);
  assert.equal(parseSim('?gps=stop:5&heading=-90', stops).heading, 270);
  assert.equal(parseSim('?gps=stop:5&heading=360', stops).heading, 0);
  assert.equal(parseSim('?gps=stop:5', stops).heading, null);
  const bad = parseSim('?gps=stop:5&heading=north', stops);
  assert.equal(bad.heading, null);
  assert.equal(bad.warnings.length, 1);
  assert.ok(bad.warnings[0].includes('heading'));
});

test('parseSim：gps=abc → fix null、仍是模擬模式、一條中文警告點名 gps', () => {
  const sim = parseSim('?gps=abc', stops);
  assert.notEqual(sim, null);
  assert.equal(sim.fix, null);
  assert.equal(sim.warnings.length, 1);
  assert.ok(hasChinese(sim.warnings[0]));
  assert.ok(sim.warnings[0].includes('gps'));
});

test('parseSim：gps=stop:99（不存在）、gps=、座標超出範圍 → fix null 且有警告', () => {
  for (const q of ['?gps=stop:99', '?gps=', '?gps=stop:', '?gps=95,10', '?gps=10,200', '?gps=1,2,3', '?gps=stop:5x']) {
    const sim = parseSim(q, stops);
    assert.notEqual(sim, null, q);
    assert.equal(sim.fix, null, q);
    assert.equal(sim.warnings.length, 1, q);
    assert.ok(hasChinese(sim.warnings[0]) && sim.warnings[0].includes('gps'), q);
  }
});

test('parseSim：got=1-3,9,99 → [1,2,3,9]，不存在的 99 丟掉並警告', () => {
  const sim = parseSim('?gps=stop:5&got=1-3,9,99', stops);
  assert.deepEqual(sim.collected, [1, 2, 3, 9]);
  assert.equal(sim.warnings.length, 1);
  assert.ok(sim.warnings[0].includes('99'));
});

test('parseSim：got 支援 1-7,9；結果去重、遞增；範圍超出資料只留存在的', () => {
  assert.deepEqual(parseSim('?gps=stop:5&got=1-7,9', stops).collected, [1, 2, 3, 4, 5, 6, 7, 9]);
  assert.deepEqual(parseSim('?gps=stop:5&got=9,3,3,1-4', stops).collected, [1, 2, 3, 4, 9]);
  const n = stops.length;
  const over = parseSim(`?gps=stop:5&got=${n - 1}-${n + 5}`, stops);
  assert.deepEqual(over.collected, [n - 1, n]);
  assert.equal(over.warnings.length, 1);
});

test('parseSim：got 格式錯的項目忽略並警告，其餘照收；反向區間算格式錯', () => {
  const sim = parseSim('?gps=stop:5&got=2,abc,5-3,4', stops);
  assert.deepEqual(sim.collected, [2, 4]);
  assert.equal(sim.warnings.length, 2);
  for (const w of sim.warnings) assert.ok(hasChinese(w) && w.includes('got'), w);
  assert.deepEqual(parseSim('?gps=stop:5&got=', stops).collected, []);
});

test('parseSim：巨大區間不會卡住', () => {
  const sim = parseSim('?gps=stop:5&got=1-999999999999', stops);
  assert.equal(sim.collected.length, stops.length);
});

test('parseSim：start=seek → seek；其他值 → preflight 並警告', () => {
  assert.equal(parseSim('?gps=stop:5&start=seek', stops).start, 'seek');
  assert.equal(parseSim('?gps=stop:5', stops).start, 'preflight');
  const bad = parseSim('?gps=stop:5&start=map', stops);
  assert.equal(bad.start, 'preflight');
  assert.equal(bad.warnings.length, 1);
});

test('parseSim：不接受前面沒有問號的查詢字串也行；多餘參數忽略', () => {
  assert.equal(parseSim('gps=stop:5&foo=1', stops).fix.lat, stop(5).lat);
});

test('createSimGeolocation：有 fix 時非同步回一次，格式同 navigator.geolocation', async () => {
  const geo = createSimGeolocation({ lat: 24.9, lng: 121.8, accuracy: 7 });
  const got = [];
  const before = Date.now();
  const id = geo.watchPosition((p) => got.push(p), () => assert.fail('不該有錯誤'), {});
  assert.deepEqual(got, [], '非同步：呼叫當下還沒回');
  await tick();
  assert.equal(got.length, 1);
  assert.deepEqual(got[0].coords, { latitude: 24.9, longitude: 121.8, accuracy: 7 });
  assert.ok(got[0].timestamp >= before && got[0].timestamp <= Date.now());
  assert.equal(typeof id, 'number');
  const one = [];
  geo.getCurrentPosition((p) => one.push(p), () => assert.fail('不該有錯誤'));
  await tick();
  assert.equal(one.length, 1);
  assert.equal(one[0].coords.latitude, 24.9);
});

test('createSimGeolocation：回傳前 clearWatch → 不再回；每次 watch 的 id 不同', async () => {
  const geo = createSimGeolocation({ lat: 1, lng: 2, accuracy: 5 });
  const got = [];
  const a = geo.watchPosition((p) => got.push(p));
  geo.clearWatch(a);
  const b = geo.watchPosition((p) => got.push(p));
  assert.notEqual(a, b);
  await tick();
  assert.equal(got.length, 1, '只有沒被取消的那一個回');
});

test('createSimGeolocation：fix 為 null → 永不回應（成功與失敗回呼都不叫）', async () => {
  const geo = createSimGeolocation(null);
  let called = 0;
  const bump = () => { called += 1; };
  geo.watchPosition(bump, bump);
  geo.getCurrentPosition(bump, bump);
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(called, 0);
  geo.clearWatch(1); // 不丟錯
});

test('createSimCompass：有 heading → 已授權、有朝向，onHeading 訂閱者會收到，可取消', async () => {
  const compass = createSimCompass(123);
  assert.equal(compass.isSupported(), true);
  assert.equal(compass.status(), 'granted');
  assert.equal(compass.lastHeading(), 123);
  assert.equal(await compass.start(), 'granted');
  const seen = [];
  const off = compass.onHeading((h) => seen.push(h));
  await tick();
  assert.deepEqual(seen, [123]);
  const seen2 = [];
  const off2 = compass.onHeading((h) => seen2.push(h));
  off2();
  await tick();
  assert.deepEqual(seen2, [], '取消訂閱後不再收到');
  off();
  compass.stop(); // 不丟錯，狀態不變
  assert.equal(compass.status(), 'granted');
  assert.equal(compass.lastHeading(), 123);
});

test('createSimCompass：heading 0 也算有朝向（不能被當成沒有）', () => {
  const compass = createSimCompass(0);
  assert.equal(compass.status(), 'granted');
  assert.equal(compass.lastHeading(), 0);
});

test('createSimCompass：沒有 heading → 不支援、unavailable、lastHeading null、start 回 unavailable', async () => {
  const compass = createSimCompass(null);
  assert.equal(compass.isSupported(), false);
  assert.equal(compass.status(), 'unavailable');
  assert.equal(compass.lastHeading(), null);
  assert.equal(await compass.start(), 'unavailable');
  const seen = [];
  compass.onHeading((h) => seen.push(h))();
  await tick();
  assert.deepEqual(seen, []);
});

test('createMemoryStorage：getItem／setItem／removeItem 只存在記憶體；初始值可讀', () => {
  const s = createMemoryStorage({ a: '1', b: { x: 2 } });
  assert.equal(s.getItem('a'), '1');
  assert.equal(s.getItem('b'), '{"x":2}');
  assert.equal(s.getItem('nope'), null);
  s.setItem('c', 'v');
  assert.equal(s.getItem('c'), 'v');
  s.removeItem('a');
  assert.equal(s.getItem('a'), null);
  assert.equal(createMemoryStorage({}).getItem('a'), null);
  assert.equal(createMemoryStorage().getItem('a'), null);
});

test('createMemoryStorage：與 progress.js 搭配（讀、存、清除）', () => {
  const s = createMemoryStorage({ [STORAGE_KEY]: { version: 1, collected: [1, 2, 9] } });
  const loaded = loadProgress(s, stops);
  assert.equal(loaded.status, 'ok');
  assert.deepEqual(loaded.progress.collected, [1, 2, 9]);
  saveProgress(s, { version: 1, collected: [1, 2, 3, 9] });
  assert.deepEqual(loadProgress(s, stops).progress.collected, [1, 2, 3, 9]);
  resetProgress(s);
  assert.equal(loadProgress(s, stops).status, 'fresh');
  assert.equal(loadProgress(createMemoryStorage({}), stops).status, 'fresh');
});
