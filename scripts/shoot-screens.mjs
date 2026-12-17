// 截圖工具（不進離線快取）：各畫面各狀態在三種手機尺寸下截圖，並回報橫向捲動。
// 用法：NODE_PATH=<playwright 所在的 node_modules> node scripts/shoot-screens.mjs <輸出資料夾>
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { launch, setPosition } from '../tests/e2e/helpers.mjs';
import { STORAGE_KEY } from '../js/progress.js';

const outDir = process.argv[2];
if (!outDir) {
  console.error('用法：node scripts/shoot-screens.mjs <輸出資料夾>');
  process.exit(2);
}
await fs.mkdir(outDir, { recursive: true });

const DATA = JSON.parse(await fs.readFile(new URL('../data/stops.json', import.meta.url), 'utf8'));
const SIZES = [[360, 740], [390, 844], [430, 932]];
const M_PER_DEG_LAT = 111194.93;
const stopAt = (index) => DATA.stops[index];
/**
 * 寶物座標往南 meters 公尺。尋寶 1 是北關最南邊的寶物，站在它南方時目標一定是它；
 * 往北就會被尋寶 7、2、8 等更近的寶物搶走目標（自由順序：目標是最近的還沒收的寶物）。
 */
const southOf = (stop, meters) => ({ lat: stop.lat - meters / M_PER_DEG_LAT, lng: stop.lng });

const seed = (page, n) =>
  page.addInitScript(([key, count]) => {
    localStorage.setItem(key, JSON.stringify({ version: 1, collected: Array.from({ length: count }, (_, i) => i + 1) }));
  }, [STORAGE_KEY, n]);

const silentGeo = (page) =>
  page.addInitScript(() => {
    const g = navigator.geolocation;
    g.watchPosition = () => 1;
    g.getCurrentPosition = () => {};
  });

const start = async (page, url) => {
  await page.goto(url);
  await page.waitForSelector('[data-screen]');
  await page.click('[data-role="start-button"]');
};

/** 「GPS 卡住了？直接答題」→ 選單 → 選尋寶 id，進手動答題。 */
const manualToQuiz = async (page, id) => {
  await page.click('[data-role="manual-button"]');
  await page.waitForSelector('[data-screen="pick"]');
  await page.click(`[data-role="pick-item"][data-stop-id="${id}"]`);
  await page.waitForSelector('[data-screen="quiz"]');
};

/** 開羅盤並餵一個朝向，讓盤面有箭頭（朝向 270 度＝西）。 */
const withCompass = async (page) => {
  if (!(await page.locator('[data-role="compass-button"]').count())) return;
  await page.click('[data-role="compass-button"]');
  await page.waitForTimeout(300);
  await page.evaluate(() =>
    window.dispatchEvent(new DeviceOrientationEvent('deviceorientationabsolute', { alpha: 90, absolute: true })));
  await page.waitForTimeout(400);
};

// 每個狀態：{ name, n（已收 1..n）, meters（站在第 at+1 個寶物南方幾公尺；at 預設 n；沒有 meters＝不設定位）, silent, run(page, app) }
const STATES = [
  { name: 'preflight', run: async (page, { server }) => { await page.goto(server.url); await page.waitForSelector('[data-screen]'); await page.waitForTimeout(1500); } },
  { name: 'preflight-inapp', ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari/604.1 Line/14.5.0', run: async (page, { server }) => { await page.goto(server.url); await page.waitForSelector('[data-screen]'); await page.waitForTimeout(800); } },
  { name: 'help', run: async (page, { server }) => { await page.goto(server.url); await page.waitForSelector('[data-screen]'); await page.click('[data-role="help-link"]'); await page.waitForSelector('[data-screen="help"]'); } },
  { name: 'seek-approach', n: 0, meters: 300, run: async (page, { server }) => { await start(page, server.url); await page.waitForSelector('[data-role="distance"]'); await withCompass(page); } },
  { name: 'seek-near', n: 0, meters: 8, run: async (page, { server }) => { await start(page, server.url); await page.waitForSelector('[data-role="near-hint"]'); await withCompass(page); } },
  { name: 'seek-travel', n: 3, meters: 2500, run: async (page, { server }) => { await start(page, server.url); await page.waitForSelector('[data-role="story-button"]'); } },
  { name: 'seek-travel-done', n: 12, meters: 2500, run: async (page, { server }) => { await start(page, server.url); await page.waitForSelector('[data-role="story-button"]'); } },
  { name: 'seek-nofix', n: 0, silent: true, run: async (page, { server }) => { await start(page, server.url); await page.waitForSelector('[data-role="status"]'); } },
  { name: 'quiz', n: 0, meters: 300, run: async (page, { server }) => { await start(page, server.url); await manualToQuiz(page, 1); await page.waitForTimeout(500); } },
  {
    name: 'quiz-wrong', n: 0, meters: 300,
    run: async (page, { server }) => {
      await start(page, server.url);
      await manualToQuiz(page, 1);
      await page.locator(`[data-role="option"]:not(:has(img[src$="${DATA.stops[0].photo}"]))`).first().click();
      await page.waitForTimeout(500);
    },
  },
  {
    name: 'card', n: 0, meters: 300,
    run: async (page, { server }) => {
      await start(page, server.url);
      await manualToQuiz(page, 1);
      await page.locator(`[data-role="option"]:has(img[src$="${DATA.stops[0].photo}"])`).click();
      await page.waitForSelector('[data-screen="card"]');
      await page.waitForTimeout(900);
    },
  },
  { name: 'pick', n: 0, meters: 300, run: async (page, { server }) => { await start(page, server.url); await page.click('[data-role="manual-button"]'); await page.waitForSelector('[data-screen="pick"]'); await page.waitForTimeout(300); } },
  {
    // 北關只剩尋寶 8，答對後這一站收齊，寶物卡下方出現北關的收齊句
    name: 'card-site-complete', n: 7, at: 7, meters: 300,
    run: async (page, { server }) => {
      await start(page, server.url);
      await manualToQuiz(page, 8);
      await page.locator(`[data-role="option"]:has(img[src$="${DATA.stops[7].photo}"])`).click();
      await page.waitForSelector('[data-role="complete-text"]');
      await page.waitForTimeout(900);
    },
  },
  { name: 'backpack', n: 6, meters: 2500, run: async (page, { server }) => { await start(page, server.url); await page.click('[data-role="backpack-button"]'); await page.waitForSelector('[data-screen="backpack"]'); await page.waitForTimeout(300); } },
  { name: 'story', n: 6, meters: 2500, run: async (page, { server }) => { await start(page, server.url); await page.click('[data-role="story-button"]'); await page.waitForSelector('[data-screen="story"]'); } },
  { name: 'complete', n: 20, run: async (page, { server }) => { await start(page, server.url); await page.waitForSelector('[data-screen="story"]'); } },
  {
    // 減少動態效果：直接是破關的最後靜止畫面
    name: 'finale-end', n: 20,
    run: async (page, { server }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await start(page, server.url);
      await page.waitForSelector('[data-screen="story"]');
      await page.click('[data-role="replay-finale-button"]');
      await page.waitForSelector('[data-role="finale-story-button"]');
      await page.waitForTimeout(500);
    },
  },
  { name: 'complete-backpack', n: 20, run: async (page, { server }) => { await start(page, server.url); await page.waitForSelector('[data-screen="story"]'); await page.click('[data-role="backpack-button"]'); await page.waitForSelector('[data-screen="backpack"]'); } },
];

let overflow = 0;
for (const [w, h] of SIZES) {
  for (const st of STATES) {
    const app = await launch({ viewport: { width: w, height: h }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, ...(st.ua ? { userAgent: st.ua } : {}) });
    try {
      const { page, context } = app;
      const errors = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      if (st.n) await seed(page, st.n);
      if (st.silent) await silentGeo(page);
      else if (st.meters != null) {
        const p = southOf(stopAt(st.at ?? st.n ?? 0) ?? DATA.stops[DATA.stops.length - 1], st.meters);
        await setPosition(context, p.lat, p.lng, 5);
      }
      await st.run(page, app);
      const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (over > 0) {
        overflow += 1;
        console.log(`橫向捲動 ${w}x${h} ${st.name}: 超出 ${over}px`);
      }
      if (errors.length) console.log(`頁面錯誤 ${w}x${h} ${st.name}: ${errors.join(' | ')}`);
      await page.screenshot({ path: path.join(outDir, `${w}x${h}-${st.name}.png`), fullPage: true });
    } catch (err) {
      console.log(`失敗 ${w}x${h} ${st.name}: ${String(err.message).split('\n')[0]}`);
    } finally {
      await app.browser.close().catch(() => {});
      await app.server.close();
    }
  }
}
console.log(`截圖完成：${outDir}（橫向捲動 ${overflow} 處）`);
