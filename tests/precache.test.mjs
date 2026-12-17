import { test } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs, readFileSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { buildPrecache } from '../scripts/build-precache.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const data = JSON.parse(readFileSync(path.join(ROOT, 'data', 'stops.json'), 'utf8'));

/** 建一個小的暫存專案，用來測版本號的穩定性與敏感度。 */
async function makeTempProject() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'geo-precache-'));
  const put = async (rel, content) => {
    const file = path.join(dir, rel);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, content);
  };
  await put('index.html', '<html></html>');
  await put('manifest.webmanifest', '{}');
  await put('css/app.css', 'body{}');
  await put('js/app.js', 'export {};');
  await put('data/stops.json', '{}');
  await put('images/stop-01.jpg', Buffer.from([0xff, 0xd8, 1, 2, 3]));
  await put('images/icons/icon-192.png', Buffer.from([0x89, 0x50, 1]));
  await put('sw.js', 'x');
  await put('docs/a.md', 'x');
  await put('tests/a.mjs', 'x');
  await put('scripts/a.mjs', 'x');
  await put('node_modules/x/index.js', 'x');
  await put('.DS_Store', 'x');
  await put('js/.hidden', 'x');
  return { dir, put, cleanup: () => fs.rm(dir, { recursive: true, force: true }) };
}

test('清單含必要檔案：入口、資料、程式、20 張尋寶照與備用照、圖示、manifest', async () => {
  const { files } = await buildPrecache(ROOT);
  for (const f of ['./', 'index.html', 'manifest.webmanifest', 'data/stops.json', 'js/app.js',
    'js/offline.js', 'css/app.css', 'images/icons/icon-192.png', 'images/icons/icon-512.png',
    'images/icons/apple-touch-icon.png']) {
    assert.ok(files.includes(f), `清單缺 ${f}`);
  }
  for (let i = 1; i <= 20; i += 1) {
    const f = `images/stop-${String(i).padStart(2, '0')}.jpg`;
    assert.ok(files.includes(f), `清單缺 ${f}`);
  }
  for (const f of ['images/pool-01.jpg', 'images/pool-02.jpg']) {
    assert.ok(files.includes(f), `清單缺 ${f}`);
  }
});

test('清單不含 sw.js、precache.json、docs／tests／scripts／node_modules 與隱藏檔', async () => {
  const { files } = await buildPrecache(ROOT);
  for (const f of files) {
    assert.ok(!['sw.js', 'precache.json', 'package.json'].includes(f), `不該快取：${f}`);
    assert.ok(!/^(docs|tests|scripts|node_modules)\//.test(f), `不該快取：${f}`);
    assert.ok(!f.split('/').some((seg) => seg.startsWith('.') && seg !== '.'), `不該快取隱藏檔：${f}`);
  }
});

test('data/stops.json 引用的每個圖片檔都在清單裡', async () => {
  const { files } = await buildPrecache(ROOT);
  const names = new Set();
  for (const s of data.stops) {
    names.add(s.photo);
    for (const d of s.distractors || []) names.add(d);
  }
  for (const p of data.photoPool) names.add(p.photo);
  assert.ok(names.size >= 22);
  for (const name of names) {
    assert.ok(files.includes(`images/${name}`), `漏快取：images/${name}`);
  }
});

test('清單排序固定、不含重複，且全為相對路徑', async () => {
  const { files } = await buildPrecache(ROOT);
  assert.equal(files[0], './');
  assert.deepEqual(files.slice(1), [...files.slice(1)].sort());
  assert.equal(new Set(files).size, files.length);
  for (const f of files) assert.ok(!f.startsWith('/') && !f.includes('\\') && !f.includes('..'), f);
});

test('同一份內容連跑兩次，版本相同；格式為 8 碼十六進位', async () => {
  const { dir, cleanup } = await makeTempProject();
  try {
    const a = await buildPrecache(dir);
    const b = await buildPrecache(dir);
    assert.equal(a.version, b.version);
    assert.match(a.version, /^[0-9a-f]{8}$/);
    assert.deepEqual(a.files, b.files);
  } finally {
    await cleanup();
  }
});

test('暫存複本：改任何一個會被快取的檔案，版本就改變', async () => {
  const { dir, put, cleanup } = await makeTempProject();
  try {
    const base = (await buildPrecache(dir)).version;
    const seen = new Set([base]);
    for (const [rel, content] of [
      ['css/app.css', 'body{color:red}'],
      ['js/app.js', 'export const a = 1;'],
      ['data/stops.json', '{"a":1}'],
      ['images/stop-01.jpg', Buffer.from([0xff, 0xd8, 9, 9, 9])],
      ['images/icons/icon-192.png', Buffer.from([0x89, 0x50, 2])],
      ['index.html', '<html>x</html>'],
    ]) {
      const original = await fs.readFile(path.join(dir, rel));
      await put(rel, content);
      const v = (await buildPrecache(dir)).version;
      assert.notEqual(v, base, `改 ${rel} 後版本沒變`);
      assert.ok(!seen.has(v), `改 ${rel} 後版本與先前某次相同`);
      seen.add(v);
      await put(rel, original);
      assert.equal((await buildPrecache(dir)).version, base, `還原 ${rel} 後版本應回到原值`);
    }
  } finally {
    await cleanup();
  }
});

test('暫存複本：新增檔案或只改檔名也會改變版本；不被快取的檔案不影響版本', async () => {
  const { dir, put, cleanup } = await makeTempProject();
  try {
    const base = (await buildPrecache(dir)).version;
    await put('docs/b.md', 'changed');
    await put('sw.js', 'changed');
    await put('tests/b.mjs', 'changed');
    assert.equal((await buildPrecache(dir)).version, base);
    await put('images/extra.jpg', Buffer.from([1]));
    const added = await buildPrecache(dir);
    assert.notEqual(added.version, base);
    assert.ok(added.files.includes('images/extra.jpg'));
  } finally {
    await cleanup();
  }
});

test('已提交的 precache.json 與現在重新計算的結果一致；若失敗請執行 npm run build', async () => {
  const committed = JSON.parse(readFileSync(path.join(ROOT, 'precache.json'), 'utf8'));
  const fresh = await buildPrecache(ROOT);
  assert.deepEqual(committed, fresh,
    'precache.json 已過期（被快取的檔案有變動）：請執行 npm run build 後再提交');
});

test('快取清單裡的每個檔案都已經 git add（沒追蹤的檔案上線後會 404，學生手機裝不起來）', async (t) => {
  let tracked;
  try {
    tracked = new Set(execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
      .split('\0').filter(Boolean));
  } catch {
    t.skip('這裡沒有 git 或不是 git 專案，略過');
    return;
  }
  if (tracked.size === 0) {
    t.skip('git 裡還沒有任何追蹤的檔案，略過');
    return;
  }
  const { files } = await buildPrecache(ROOT);
  const untracked = files.filter((f) => f !== './' && !tracked.has(f));
  assert.deepEqual(untracked, [],
    `這些檔案在 precache.json 的清單裡，但還沒有 git add（上傳後會找不到檔案，學生手機會裝不起來）：${untracked.join('、')}。`
    + '如果是你剛放進來的新照片或新檔案，請對 AI 助理說「請把新檔案 git add」；'
    + '如果是不該出現在 css/、js/、data/、images/、fonts/ 的多餘檔案（備份檔、暫存檔），請刪掉它，再執行 npm run build。');
});

test('sw.js 內的 VERSION 與 precache.json 一致；若失敗請執行 npm run build', () => {
  const committed = JSON.parse(readFileSync(path.join(ROOT, 'precache.json'), 'utf8'));
  const sw = readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  const m = sw.match(/^const VERSION = '([0-9a-f]{8})';$/m);
  assert.ok(m, 'sw.js 找不到 const VERSION = \'xxxxxxxx\'; 這一行');
  assert.equal(m[1], committed.version, 'sw.js 的 VERSION 已過期：請執行 npm run build 後再提交');
});

test('manifest 與圖示檔：相對路徑、standalone、圖示檔存在', () => {
  const manifest = JSON.parse(readFileSync(path.join(ROOT, 'manifest.webmanifest'), 'utf8'));
  assert.equal(manifest.start_url, './');
  assert.equal(manifest.scope, './');
  assert.equal(manifest.display, 'standalone');
  assert.ok(manifest.icons.length >= 2);
  for (const icon of manifest.icons) {
    assert.ok(!icon.src.startsWith('/') && !/^https?:/.test(icon.src), `圖示路徑要相對：${icon.src}`);
    assert.ok(existsSync(path.join(ROOT, icon.src)), `圖示檔不存在：${icon.src}`);
  }
  assert.ok(existsSync(path.join(ROOT, 'images/icons/apple-touch-icon.png')));
});

test('清單含字型子集', async () => {
  const { files } = await buildPrecache(ROOT);
  assert.ok(files.includes('fonts/display-subset.woff2'), '清單缺 fonts/display-subset.woff2（離線時顯示字型會消失）');
});

test('預快取總量不超過 6,500,000 位元組', async () => {
  const { files } = await buildPrecache(ROOT);
  let total = 0;
  for (const f of files) {
    if (f === './') continue;
    total += (await fs.stat(path.join(ROOT, f))).size;
  }
  assert.ok(total <= 6_500_000, `預快取總量 ${total} 位元組，超過 6,500,000；先縮小美術（字型不刪）`);
});

test('清單含 ART 裡每一張可用的美術（設為 null 的走備援，不要求檔案）', async () => {
  const { ART } = await import('../js/ui/art.js');
  const { files } = await buildPrecache(ROOT);
  const paths = [ART.hero, ...data.sites.map((s) => ART.sites[s.id])].filter((p) => p !== null && p !== undefined);
  assert.ok(paths.length >= 1);
  for (const f of paths) assert.ok(files.includes(f), `清單缺 ${f}`);
});
