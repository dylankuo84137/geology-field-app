// 檢查 data/stops.json：node scripts/check-content.mjs [--strict]
// 缺圖檔在 Task 4 之前允許，只有 --strict 才算錯。
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { validateContent } from '../js/content.js';

const strict = process.argv.includes('--strict');
const root = new URL('../', import.meta.url);
const data = JSON.parse(readFileSync(new URL('data/stops.json', root), 'utf8'));

const errors = validateContent(data, { strict });

const files = new Set();
for (const s of Array.isArray(data.stops) ? data.stops : []) {
  if (!s || typeof s !== 'object') continue; // 空項目已由 validateContent 回報，這裡不要再當掉
  files.add(s.photo);
  for (const f of Array.isArray(s.distractors) ? s.distractors : []) files.add(f);
}
for (const p of Array.isArray(data.photoPool) ? data.photoPool : []) {
  if (p && typeof p === 'object') files.add(p.photo);
}

const missing = [...files]
  .filter(Boolean)
  .filter((f) => !existsSync(fileURLToPath(new URL(`images/${f}`, root))))
  .sort();

if (missing.length > 0) {
  if (strict) {
    for (const f of missing) errors.push(`缺少圖檔 images/${f}`);
  } else {
    console.warn(`提醒：尚缺 ${missing.length} 個圖檔（非 --strict 不算錯）`);
  }
}

if (errors.length > 0) {
  for (const e of errors) console.error(`錯誤：${e}`);
  console.error(`共 ${errors.length} 個錯誤`);
  process.exit(1);
}
console.log(`內容檢查通過${strict ? '（strict）' : ''}`);
