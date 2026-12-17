// 美術素材與 App 圖示：檔案存在、大小在預算內、尺寸正確；manifest 的主題色改成深海藍綠。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ART } from '../js/ui/art.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const data = JSON.parse(readFileSync(path.join(ROOT, 'data', 'stops.json'), 'utf8'));

const pngSize = (file) => {
  const buf = readFileSync(file);
  assert.equal(buf.toString('latin1', 1, 4), 'PNG', `${file} 不是 PNG`);
  return [buf.readUInt32BE(16), buf.readUInt32BE(20)];
};

test('ART 內每個非 null 的路徑都有檔案', () => {
  const paths = [ART.hero, ...Object.values(ART.sites)].filter((p) => p !== null);
  assert.ok(paths.length >= 1, 'ART 至少要有一張可用美術');
  for (const p of paths) assert.ok(existsSync(path.join(ROOT, p)), `缺少 ${p}`);
});

test('ART.sites 涵蓋 data.sites 的每個地點（可為 null，走備援）', () => {
  for (const site of data.sites) {
    assert.ok(Object.hasOwn(ART.sites, site.id), `ART.sites 缺 ${site.id}`);
  }
});

test('首頁主視覺 <= 160,000 位元組；每張地點徽章 <= 60,000 位元組', () => {
  if (ART.hero) assert.ok(statSync(path.join(ROOT, ART.hero)).size <= 160_000, 'hero 太大');
  for (const [id, p] of Object.entries(ART.sites)) {
    if (p) assert.ok(statSync(path.join(ROOT, p)).size <= 60_000, `${id} 徽章太大`);
  }
});

test('App 圖示尺寸：192、512、apple-touch 180', () => {
  const dir = path.join(ROOT, 'images', 'icons');
  assert.deepEqual(pngSize(path.join(dir, 'icon-192.png')), [192, 192]);
  assert.deepEqual(pngSize(path.join(dir, 'icon-512.png')), [512, 512]);
  assert.deepEqual(pngSize(path.join(dir, 'apple-touch-icon.png')), [180, 180]);
});

test('manifest 的 theme_color 與 background_color 是深海藍綠 #0b2a33', () => {
  const m = JSON.parse(readFileSync(path.join(ROOT, 'manifest.webmanifest'), 'utf8'));
  assert.equal(m.theme_color.toLowerCase(), '#0b2a33');
  assert.equal(m.background_color.toLowerCase(), '#0b2a33');
});
