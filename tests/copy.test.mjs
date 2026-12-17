// 用語檢查：全專案不使用「找」＋「點」這個自創詞（大陸口氣），統一為「尋寶畫面」「尋寶」。
// 禁用詞在檔內以字串相加組成，避免本檔自己被掃到。
import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BANNED = '找' + '點';
const SELF = path.join(ROOT, 'tests', 'copy.test.mjs');
const TEXT_EXT = new Set(['.js', '.mjs', '.css', '.html', '.md', '.json', '.txt', '.webmanifest']);

async function walk(rel) {
  const abs = path.join(ROOT, rel);
  const stat = await fs.stat(abs).catch(() => null);
  if (!stat) return [];
  if (stat.isFile()) return [abs];
  const out = [];
  for (const entry of await fs.readdir(abs, { withFileTypes: true })) {
    const child = path.join(rel, entry.name);
    if (entry.isDirectory()) out.push(...(await walk(child)));
    else if (TEXT_EXT.has(path.extname(entry.name).toLowerCase())) out.push(path.join(ROOT, child));
  }
  return out;
}

test('專案文字不含「找點」', async () => {
  const targets = ['js', 'css', 'index.html', 'README.md', 'docs/老師修改指南.md', 'docs/飛航模式測試清單.md', 'tests'];
  const files = (await Promise.all(targets.map(walk))).flat().filter((f) => f !== SELF);
  assert.ok(files.length > 20, '應該掃到所有程式與文件檔');
  const hits = [];
  for (const file of files) {
    const lines = (await fs.readFile(file, 'utf8')).split('\n');
    lines.forEach((line, i) => {
      if (line.includes(BANNED)) hits.push(`${path.relative(ROOT, file)}:${i + 1}`);
    });
  }
  assert.deepEqual(hits, [], `這些位置還有禁用詞：\n${hits.join('\n')}`);
});
