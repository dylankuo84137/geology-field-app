import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, statSync } from 'node:fs';

const data = JSON.parse(
  readFileSync(new URL('../data/stops.json', import.meta.url), 'utf8')
);
const imgUrl = (name) => new URL(`../images/${name}`, import.meta.url);

const names = [
  ...data.stops.map((s) => s.photo),
  ...data.photoPool.map((p) => p.photo),
];

test('照片清單：20 張尋寶照片加 2 張備用照片', () => {
  assert.equal(data.stops.length, 20);
  assert.equal(data.photoPool.length, 2);
});

test('每個 stops[].photo 與 photoPool[].photo 都存在於 images/', () => {
  for (const name of names) {
    assert.ok(existsSync(imgUrl(name)), `缺檔：images/${name}`);
  }
});

test('每張照片 ≤ 400 KB，且檔頭是 JPEG（FF D8）', () => {
  for (const name of names) {
    const buf = readFileSync(imgUrl(name));
    assert.ok(buf.length <= 400 * 1024, `${name} 過大：${buf.length} bytes`);
    assert.equal(buf[0], 0xff, `${name} 檔頭不是 JPEG`);
    assert.equal(buf[1], 0xd8, `${name} 檔頭不是 JPEG`);
  }
});

test('全部照片加總 ≤ 6 MB', () => {
  const total = names.reduce((sum, n) => sum + statSync(imgUrl(n)).size, 0);
  assert.ok(total <= 6 * 1024 * 1024, `總計 ${total} bytes`);
});
