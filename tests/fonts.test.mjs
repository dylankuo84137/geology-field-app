// 顯示字型子集：字元表要涵蓋資料與畫面程式裡的所有中文字，否則那幾個字會暫時換成系統字型（不會壞，但不統一）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const data = JSON.parse(readFileSync(path.join(ROOT, 'data', 'stops.json'), 'utf8'));
const charset = () => new Set(readFileSync(path.join(ROOT, 'fonts', 'charset.txt'), 'utf8'));
const CJK = /[　-〿一-鿿＀-￯]/g;

const missing = (text, set) => [...new Set(text.match(CJK) ?? [])].filter((c) => !set.has(c));

test('charset.txt 涵蓋所有地點名與主題名的每個字', () => {
  const set = charset();
  const text = [...data.sites.map((s) => s.name), ...data.stops.map((s) => s.topic), ...data.stops.map((s) => s.studentName)].join('');
  assert.deepEqual(missing(text, set), [], '這些字不在 fonts/charset.txt，請重跑 scripts/build-font.py');
});

test('charset.txt 涵蓋畫面程式裡的固定中文字串', async () => {
  const set = charset();
  const files = [];
  for (const dir of ['js/screens', 'js/ui']) {
    for (const name of await fs.readdir(path.join(ROOT, dir))) {
      if (name.endsWith('.js')) files.push(path.join(ROOT, dir, name));
    }
  }
  assert.ok(files.length >= 8, '應該掃到所有畫面與元件檔');
  const gaps = [];
  for (const file of files) {
    const text = (await fs.readFile(file, 'utf8')).split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
    const miss = missing(text, set);
    if (miss.length) gaps.push(`${path.relative(ROOT, file)}: ${miss.join('')}`);
  }
  assert.deepEqual(gaps, [], '這些字不在 fonts/charset.txt，請重跑 scripts/build-font.py');
});

test('字型檔存在且小於 400 KB', async () => {
  const stat = await fs.stat(path.join(ROOT, 'fonts', 'display-subset.woff2'));
  assert.ok(stat.size > 10_000, '字型檔太小，可能是空的');
  assert.ok(stat.size < 400 * 1024, `字型檔 ${stat.size} 位元組，超過 400 KB；縮小字元範圍而不是放寬門檻`);
});

test('字型授權檔 OFL.txt 隨專案保存', async () => {
  const text = await fs.readFile(path.join(ROOT, 'fonts', 'OFL.txt'), 'utf8');
  assert.ok(text.includes('SIL Open Font License'));
});
