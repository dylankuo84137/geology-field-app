// 端到端測試共用工具：靜態伺服器與 Chromium 啟動。
// Playwright 不隨專案安裝；執行時以 NODE_PATH 指向已有的安裝位置。
import http from 'node:http';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)('playwright');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
};

/**
 * 以專案根目錄為根的靜態伺服器。
 * opts.dataTransform：改寫回傳的 data/stops.json（傳入解析後的物件，回傳新物件）。
 * opts.respond：對每個檔案呼叫 respond(rel, body:Buffer)，回傳新的 Buffer 即改寫內容，回傳 undefined 則照原樣。
 *   rel 形如 '/sw.js'；每次請求都會呼叫，所以測試可在途中改變伺服器行為（例如模擬發布新版）。
 * @returns {Promise<{url:string, close():Promise<void>}>}
 */
export async function startServer(port = 0, opts = {}) {
  const server = http.createServer(async (req, res) => {
    try {
      const pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      let rel = pathname.endsWith('/') ? pathname + 'index.html' : pathname;
      const file = path.join(ROOT, rel);
      if (file !== ROOT && !file.startsWith(ROOT + path.sep)) {
        res.writeHead(403).end('forbidden');
        return;
      }
      let body = await fs.readFile(file);
      const ext = path.extname(file).toLowerCase();
      if (opts.dataTransform && rel === '/data/stops.json') {
        body = Buffer.from(JSON.stringify(opts.dataTransform(JSON.parse(body.toString('utf8')))));
      }
      if (opts.respond) {
        const replaced = opts.respond(rel, body);
        if (replaced !== undefined) body = replaced;
      }
      res.writeHead(200, {
        'content-type': MIME[ext] || 'application/octet-stream',
        'cache-control': 'no-store',
      });
      res.end(body);
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('not found');
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  const url = `http://127.0.0.1:${server.address().port}/`;
  return {
    url,
    close: () => new Promise((resolve) => {
      server.closeAllConnections?.();
      server.close(() => resolve());
    }),
  };
}

/**
 * 啟動無頭 Chromium、伺服器與一個分頁。
 * opts：geolocation、userAgent、dataTransform、respond、offline、port，其餘 context 選項照傳。
 * @returns {Promise<{browser, context, page, server}>}
 */
export async function launch(opts = {}) {
  const { dataTransform, respond, port, ...contextOpts } = opts;
  const server = await startServer(port ?? 0, { dataTransform, respond });
  let browser;
  try {
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
    const context = await browser.newContext({
      permissions: ['geolocation'],
      serviceWorkers: 'allow',
      ...contextOpts,
    });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    return { browser, context, page, server };
  } catch (err) {
    await browser?.close().catch(() => {});
    await server.close();
    throw err;
  }
}

/** 設定模擬 GPS 位置。 */
export async function setPosition(context, lat, lng, accuracy = 5) {
  await context.setGeolocation({ latitude: lat, longitude: lng, accuracy });
}
