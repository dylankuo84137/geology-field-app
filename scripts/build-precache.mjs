// 產生預快取清單 precache.json，並把版本號寫進 sw.js。
// 用法：npm run build（改動任何會被快取的檔案後都要重跑，再提交）。
//
// 版本號 = 所有「會被快取的檔案」之路徑與內容的 sha256 前 8 碼。
// sw.js 本身不在清單裡，但版本號會被寫進 sw.js 的 `const VERSION = '…';` 這一行：
// 瀏覽器只有在 sw.js 的位元組有變時才會安裝新版 Service Worker，
// 所以「內容變了 → 版本號變 → sw.js 變 → 瀏覽器偵測到更新」。
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT_FILES = ['index.html', 'manifest.webmanifest'];
const DIRS = ['css', 'js', 'data', 'images', 'fonts'];
const VERSION_LINE = /^const VERSION = '[^']*';$/m;

async function exists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

/** 遞迴列出目錄內所有檔案（相對 root、以 / 分隔）；略過隱藏檔與隱藏資料夾。 */
async function walk(root, rel) {
  const out = [];
  const entries = await fs.readdir(path.join(root, rel), { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const childRel = `${rel}/${entry.name}`;
    if (entry.isDirectory()) out.push(...(await walk(root, childRel)));
    else if (entry.isFile()) out.push(childRel);
  }
  return out;
}

/**
 * @param {string} rootDir 專案根目錄
 * @returns {Promise<{version:string, files:string[]}>}
 */
export async function buildPrecache(rootDir) {
  const found = [];
  for (const f of ROOT_FILES) {
    if (await exists(path.join(rootDir, f))) found.push(f);
  }
  for (const dir of DIRS) {
    if (await exists(path.join(rootDir, dir))) found.push(...(await walk(rootDir, dir)));
  }
  found.sort();

  const hash = createHash('sha256');
  for (const rel of found) {
    const content = await fs.readFile(path.join(rootDir, ...rel.split('/')));
    hash.update(`${rel}\0${content.length}\0`);
    hash.update(content);
  }
  return { version: hash.digest('hex').slice(0, 8), files: ['./', ...found] };
}

/** 寫入 precache.json（排序固定、結尾換行），並更新 sw.js 的 VERSION。 */
export async function writeBuild(rootDir) {
  const result = await buildPrecache(rootDir);
  const swPath = path.join(rootDir, 'sw.js');
  const sw = await fs.readFile(swPath, 'utf8');
  if (!VERSION_LINE.test(sw)) {
    throw new Error("sw.js 找不到 `const VERSION = '…';` 這一行，無法寫入版本號");
  }
  const stamped = sw.replace(VERSION_LINE, `const VERSION = '${result.version}';`);
  if (stamped !== sw) await fs.writeFile(swPath, stamped);
  await fs.writeFile(path.join(rootDir, 'precache.json'), `${JSON.stringify(result, null, 2)}\n`);
  return result;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const { version, files } = await writeBuild(root);
  console.log(`precache.json 已更新：版本 ${version}，${files.length} 個檔案`);
}
