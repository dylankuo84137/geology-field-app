import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  haversineMeters,
  bearingDegrees,
  offsetPoint,
  formatDistance,
  mapsUrl,
} from '../js/geo.js';

const data = JSON.parse(
  readFileSync(new URL('../data/stops.json', import.meta.url), 'utf8')
);
const stop = (id) => data.stops.find((s) => s.id === id);

test('haversineMeters：尋寶 3 → 4 約 11 公尺（±2）', () => {
  const d = haversineMeters(stop(3), stop(4));
  assert.ok(Math.abs(d - 11) <= 2, `實得 ${d}`);
});

test('haversineMeters：尋寶 8 → 9 約 12388 公尺（±50）', () => {
  const d = haversineMeters(stop(8), stop(9));
  assert.ok(Math.abs(d - 12388) <= 50, `實得 ${d}`);
});

test('haversineMeters：同點為 0、對稱', () => {
  const a = { lat: 24.91, lng: 121.87 };
  const b = { lat: 24.99, lng: 121.97 };
  assert.equal(haversineMeters(a, a), 0);
  assert.equal(haversineMeters(a, b), haversineMeters(b, a));
});

test('bearingDegrees：正北 0、正東約 90、正南 180、正西約 270', () => {
  const o = { lat: 24.9, lng: 121.9 };
  assert.ok(Math.abs(bearingDegrees(o, { lat: 25.0, lng: 121.9 }) - 0) < 1e-6);
  assert.ok(Math.abs(bearingDegrees(o, { lat: 24.9, lng: 122.0 }) - 90) < 0.5);
  assert.ok(Math.abs(bearingDegrees(o, { lat: 24.8, lng: 121.9 }) - 180) < 1e-6);
  assert.ok(Math.abs(bearingDegrees(o, { lat: 24.9, lng: 121.8 }) - 270) < 0.5);
});

test('bearingDegrees：結果落在 [0, 360)', () => {
  const o = { lat: 24.9, lng: 121.9 };
  for (const t of [
    { lat: 24.8, lng: 121.8 },
    { lat: 25.0, lng: 121.8 },
    { lat: 24.8, lng: 122.0 },
    { lat: 25.0, lng: 122.0 },
  ]) {
    const b = bearingDegrees(o, t);
    assert.ok(b >= 0 && b < 360, `實得 ${b}`);
  }
});

test('formatDistance：<1000 取整公尺', () => {
  assert.equal(formatDistance(120), '120 公尺');
  assert.equal(formatDistance(119.6), '120 公尺');
  assert.equal(formatDistance(0), '0 公尺');
});

test('formatDistance：1000–9999 一位小數公里', () => {
  assert.equal(formatDistance(1388), '1.4 公里');
  assert.equal(formatDistance(1000), '1.0 公里');
  assert.equal(formatDistance(9949), '9.9 公里');
});

test('formatDistance：>=10000 整數公里', () => {
  assert.equal(formatDistance(12388), '12 公里');
  assert.equal(formatDistance(10000), '10 公里');
});

test('mapsUrl：Google 地圖搜尋網址', () => {
  assert.equal(
    mapsUrl({ lat: 24.910519, lng: 121.876436 }),
    'https://www.google.com/maps/search/?api=1&query=24.910519,121.876436'
  );
});

test('offsetPoint：往東 100 公尺 → 距離約 100（±0.5）、方位約 90', () => {
  const p = { lat: 24.9105, lng: 121.8764 };
  const q = offsetPoint(p, 100, 90);
  assert.ok(Math.abs(haversineMeters(p, q) - 100) <= 0.5, `距離 ${haversineMeters(p, q)}`);
  assert.ok(Math.abs(bearingDegrees(p, q) - 90) <= 0.5, `方位 ${bearingDegrees(p, q)}`);
});

test('offsetPoint：東南西北與斜向，距離與方位都對；0 公尺回到原點', () => {
  const p = { lat: 24.9105, lng: 121.8764 };
  for (const [deg, expected] of [[0, 0], [90, 90], [180, 180], [270, 270], [45, 45]]) {
    const q = offsetPoint(p, 250, deg);
    assert.ok(Math.abs(haversineMeters(p, q) - 250) <= 0.5, `${deg}° 距離 ${haversineMeters(p, q)}`);
    const diff = Math.abs(bearingDegrees(p, q) - expected);
    assert.ok(Math.min(diff, 360 - diff) <= 0.5, `${deg}° 方位 ${bearingDegrees(p, q)}`);
  }
  assert.ok(haversineMeters(p, offsetPoint(p, 0, 123)) < 0.001);
});
