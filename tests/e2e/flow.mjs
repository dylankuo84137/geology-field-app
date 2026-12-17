// 端到端流程：依序跑所有情境，每個情境一行 PASS／FAIL。
// 執行：node tests/e2e/flow.mjs（Playwright 需可被解析，例如設定 NODE_PATH）
// 之後的 task 往 scenarios 陣列追加 {name, fn} 即可。
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { launch, setPosition } from './helpers.mjs';
import { mapsUrl, offsetPoint, haversineMeters, formatDistance } from '../../js/geo.js';
import { STORAGE_KEY } from '../../js/progress.js';
import { pickTarget, fallbackStop } from '../../js/target.js';

const LINE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari/604.1 Line/14.5.0';
const IN_APP_WARNING = '請改用 Safari 或 Chrome 開啟';

/** 在 fn 前後處理啟動與關閉，確保不留下瀏覽器與伺服器。 */
async function withApp(opts, fn) {
  const app = await launch(opts);
  try {
    return await fn(app);
  } finally {
    await app.browser.close().catch(() => {});
    await app.server.close();
  }
}

const open = async ({ page, server }) => {
  await page.goto(server.url);
  await page.waitForSelector('[data-screen]');
};

// --- Task 7：尋寶畫面用的工具 ---
const DATA = JSON.parse(await fs.readFile(new URL('../../data/stops.json', import.meta.url), 'utf8'));
const STOP1 = DATA.stops[0];
/** 尋寶 1 的兩張干擾照片（取自資料，不寫死檔名；老師改干擾照片時測試不必跟著改）。 */
const [STOP1_WRONG_A, STOP1_WRONG_B] = STOP1.distractors;
const M_PER_DEG_LAT = 111194.93; // 與 js/geo.js 的地球半徑一致
/** 寶物座標往北 meters 公尺處的位置。 */
const northOf = (stop, meters) => ({ lat: stop.lat + meters / M_PER_DEG_LAT, lng: stop.lng });
/**
 * 寶物座標往南 meters 公尺處。尋寶 1 是北關最南邊的寶物：還沒收任何寶物時，站在它南方（不論多遠），
 * 目標（最近的寶物；車上模式時是下一站北關裡最近的）都是尋寶 1。往北就不一定了：
 * 尋寶 7 在尋寶 1 北方約 12 公尺，再遠一點則是尋寶 2、8 或土地公廟一帶的 3–6 比較近。
 */
const southOf = (stop, meters) => northOf(stop, -meters);
const placeSouth = (context, meters, accuracy = 5) => {
  const p = southOf(STOP1, meters);
  return setPosition(context, p.lat, p.lng, accuracy);
};
const stopById = (id) => DATA.stops.find((s) => s.id === id);
/** 新規則（js/target.js）算出的目標：進度 collected、定位 pos（null ＝ 沒有定位）、上一次的目標編號。 */
const expectTarget = (collected, pos, prevId = null) =>
  pickTarget(DATA, { version: 1, collected }, pos && { accuracy: 5, ...pos }, prevId, DATA.settings);
/** 沒有定位時的目標（fallbackStop）。 */
const expectFallback = (collected) => fallbackStop(DATA, { version: 1, collected });
/** 頂端標題「{地點名}　尋寶 N」。 */
const titleOf = (stop) => `${DATA.sites.find((s) => s.id === stop.siteId).name}　${stop.studentName}`;

/**
 * 在頁面載入前裝上定位監聽記錄：started／cleared 記 watchPosition 與 clearWatch，
 * fixes 記「頁面實際收到的定位回呼次數」，one 記 getCurrentPosition 呼叫次數。
 * opts.silent：watchPosition／getCurrentPosition 永遠不回傳（模擬定位一直沒結果）。
 */
const installGeoSpy = (page, { silent = false } = {}) =>
  page.addInitScript((silentMode) => {
    window.__geo = { started: 0, cleared: [], fixes: 0, one: 0 };
    const g = navigator.geolocation;
    const watch = g.watchPosition.bind(g);
    const clear = g.clearWatch.bind(g);
    const one = g.getCurrentPosition.bind(g);
    g.watchPosition = (ok, err, opts) => {
      window.__geo.started += 1;
      if (silentMode) return window.__geo.started;
      return watch((pos) => { window.__geo.fixes += 1; ok(pos); }, err, opts);
    };
    g.clearWatch = (id) => { window.__geo.cleared.push(id); if (!silentMode) clear(id); };
    g.getCurrentPosition = (ok, err, opts) => {
      window.__geo.one += 1;
      if (!silentMode) one(ok, err, opts);
    };
  }, silent);

/**
 * 用「記錄呼叫的外殼」包住真正的答題畫面：把收到的 params 記在 window.__quizCalls，再交給真的 mount。
 * （Task 8 起答題畫面是真的；seek 的情境只是要看 seek 用什麼 params 呼叫它。）
 */
const installQuizStub = (page) =>
  page.evaluate(async () => {
    const { registerScreen } = await import('./js/app.js');
    const real = await import('./js/screens/quiz.js');
    window.__quizCalls = [];
    registerScreen('quiz', {
      mount(root, ctx, params) {
        window.__quizCalls.push(params);
        return real.mount(root, ctx, params);
      },
    });
  });

/** 開啟出發前檢查頁、裝好假答題畫面、按「開始」進入尋寶畫面。 */
async function enterSeek(app, { quizStub = true } = {}) {
  await open(app);
  if (quizStub) await installQuizStub(app.page);
  await app.page.click('[data-role="start-button"]');
  // 人已站在目標上時 seek 會立刻切到答題畫面，所以兩個都算「進來了」
  await app.page.waitForSelector('[data-screen="seek"], [data-screen="quiz"]');
}

/** 登錄一個會把 ctx 存到 window.__ctx 的畫面，借用說明頁入口進去（只在這個測試頁面裡替換）。 */
async function installCtxProbe(page) {
  await page.evaluate(async () => {
    const { registerScreen } = await import('./js/app.js');
    registerScreen('help', { mount(root, ctx) { window.__ctx = ctx; root.textContent = 'probe'; } });
  });
  await page.click('[data-role="help-link"]');
  await page.waitForSelector('[data-screen="help"]');
}

/** 羅盤盤面「沒有方向資料」的樣子：盤面變暗，沒有北東南西（text）與目標箭頭。 */
const expectDialNoDirection = async (page) => {
  assert.equal(await page.locator('[data-role="arrow"].dim').count(), 1, '盤面變暗');
  assert.equal(await page.locator('[data-role="arrow"] text').count(), 0, '沒有朝向時不畫北東南西');
  assert.equal(await page.locator('[data-role="arrow"] .needle *').count(), 0, '沒有朝向時不畫目標箭頭');
};
const needleStyle = (page) => page.evaluate(() => document.querySelector('[data-role="arrow"] .needle')?.getAttribute('style') ?? null);
const ringStyle = (page) => page.evaluate(() => document.querySelector('[data-role="arrow"] .ring')?.getAttribute('style') ?? null);
const screenOf = (page) => page.getAttribute('[data-screen]', 'data-screen');
/** 按手機的返回鍵，等到指定畫面出現並穩定一下，再確認停在那個畫面。 */
const pressBack = async (page, expected) => {
  await page.goBack();
  await page.waitForSelector(`[data-screen="${expected}"]`);
  await page.waitForTimeout(300);
  assert.equal(await screenOf(page), expected);
};
const seekText = (page) => page.textContent('[data-screen="seek"]');
const distanceText = async (page) => (await page.textContent('[data-screen="seek"] [data-role="distance"]')).trim();
const seekHasNoErrors = (page) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
};
const setVisibility = (page, state) =>
  page.evaluate((st) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => st });
    document.dispatchEvent(new Event('visibilitychange'));
  }, state);


// --- Task 8：答題與寶物卡用的工具 ---
/** 把空白的題目、提示、卡片說明、故事片段填成測試字串（placeholder 資料沒有這些內容）。 */
const fillContent = (d) => {
  d.stops.forEach((st, i) => {
    st.question = `題目${i + 1}：請選出符合的那一張`;
    st.hint = `提示${i + 1}：再看看岩石表面`;
    st.cardText = `卡片說明${i + 1}`;
    st.storyFragment = `故事片段${i + 1}`;
  });
  return d;
};
const FILLED = { dataTransform: fillContent };

// --- Task 9：背包與故事用的工具 ---
const OPENING = '開場白：海邊的石頭會說話';
const ENDING = '結尾：二十張寶物都收齊了，海邊的故事說完了';
const chapterOf = (siteId) => `章節文字：${siteId}`;
const fillStory = (d) => {
  fillContent(d);
  d.story.opening = OPENING;
  d.story.ending = ENDING;
  d.sites.forEach((site) => { site.chapter = chapterOf(site.id); });
  return d;
};
const STORYFILL = { dataTransform: fillStory };
/** 把題目、提示、卡片說明、故事片段與故事文字全部清空（模擬還沒擬稿的資料；真實檔案已有草稿）。 */
const blankContent = (d) => {
  d.stops.forEach((st) => { st.question = ''; st.hint = ''; st.cardText = ''; st.storyFragment = ''; });
  d.story.opening = '';
  d.story.ending = '';
  d.sites.forEach((site) => { site.chapter = ''; });
  return d;
};
const BLANK = { dataTransform: blankContent };
/** 頁面載入前就把進度寫成「已領前 n 張」。 */
const seedProgress = (page, n) =>
  page.addInitScript(([key, count]) => {
    localStorage.setItem(key, JSON.stringify({ version: 1, collected: Array.from({ length: count }, (_, i) => i + 1) }));
  }, [STORAGE_KEY, n]);
/**
 * 畫面 HTML 去掉背包分組標題（h3）的完整地點名稱後的內容。標題會顯示地點名稱（學生本來就看得到），
 * 而有的主題名剛好是地點名的一部分（例如「秘境」在「萊萊秘境」裡），不能因此誤判成洩題；
 * 其餘位置（格子、aria-label、屬性）仍照原樣檢查。
 */
const htmlWithoutSiteNames = (page, screen) =>
  page.evaluate((sel) => {
    const clone = document.querySelector(sel).cloneNode(true);
    clone.querySelectorAll('.group-head h3').forEach((h) => h.remove()); // 只拿掉分組標題裡的完整地點名稱
    return clone.innerHTML;
  }, `[data-screen="${screen}"]`);
const slots = (page) => page.locator('[data-screen="backpack"] [data-role="slot"]');
/** 畫面上所有「文字內容為空」的區塊（段落、標題、區段）。 */
const emptyBlocks = (page, screen) =>
  page.locator(`[data-screen="${screen}"] p, [data-screen="${screen}"] h1, [data-screen="${screen}"] h2, [data-screen="${screen}"] h3, [data-screen="${screen}"] section, [data-screen="${screen}"] article`)
    .evaluateAll((ns) => ns.filter((n) => n.textContent.trim() === '').length);
const STOP1_Q = '題目1：請選出符合的那一張';
const STOP1_HINT = '提示1：再看看岩石表面';
const readProgress = (page) =>
  page.evaluate((k) => JSON.parse(localStorage.getItem(k)), STORAGE_KEY);
const optionFor = (page, file) => page.locator(`[data-screen="quiz"] button:has(img[src$="${file}"])`);
const stopTitle = async (page) => (await page.textContent('[data-role="stop-title"]')).trim();
/** 「GPS 卡住了？直接答題」→ 清單 → 點指定寶物 → 該寶物的答題畫面（直接答題模式）。 */
const manualToQuiz = async (page, stopId) => {
  await page.click('[data-role="manual-button"]');
  await page.waitForSelector('[data-screen="pick"]');
  await page.click(`[data-role="pick-item"][data-stop-id="${stopId}"]`);
  await page.waitForSelector('[data-screen="quiz"]');
};
/** 「確定走開」要等的時間（5 秒）再加一點餘裕：要證明『沒有走開』時至少等這麼久。 */
const LEAVE_WAIT_MS = 6500;
/** 卡片剛出現的 500 ms 內會忽略「收進背包」（防連點）；一般操作要先等過這段才按。 */
const CARD_GUARD_MS = 550;
const clickCollect = async (page) => {
  await page.waitForTimeout(CARD_GUARD_MS);
  await page.click('[data-role="collect-button"]');
};

// --- 破關畫面用的工具 ---
const N_STOPS = DATA.stops.length;
/** seedProgress 寫的是前 N-1 個編號，剩下的就是最後一個寶物。 */
const LAST_STOP = DATA.stops[N_STOPS - 1];
/** 同 seedProgress，但 localStorage 已有進度時不改（重新整理後不會被改回原本的張數）。 */
const seedProgressOnce = (page, n) =>
  page.addInitScript(([key, count]) => {
    if (localStorage.getItem(key) !== null) return;
    localStorage.setItem(key, JSON.stringify({ version: 1, collected: Array.from({ length: count }, (_, i) => i + 1) }));
  }, [STORAGE_KEY, n]);
/** 記下這一頁掛過的每個畫面名稱（window.__screens，依序；mount 裡立刻轉走的畫面也記）。 */
const recordScreens = (page) =>
  page.addInitScript(() => {
    window.__screens = [];
    new MutationObserver((records) => {
      for (const r of records) {
        for (const n of r.addedNodes) if (n.nodeType === 1 && n.dataset.screen) window.__screens.push(n.dataset.screen);
      }
    }).observe(document, { childList: true, subtree: true });
  });
/** 已收 N-1 個（進度要先寫好）、站在最後一個寶物上：自動進答題 → 答對 → 收進背包 → 等破關畫面出現。 */
async function answerLastToFinale(app) {
  const { page, context } = app;
  await setPosition(context, LAST_STOP.lat, LAST_STOP.lng, 5);
  await enterSeek(app, { quizStub: false });
  await page.waitForSelector('[data-screen="quiz"]');
  await optionFor(page, LAST_STOP.photo).click();
  await page.waitForSelector('[data-screen="card"]');
  await clickCollect(page);
  await page.waitForSelector('[data-role="finale"]');
}
/**
 * 破關畫面目前的樣子：標題、數量、按鈕是否完整顯示（visibility visible 且不透明）；
 * 畫面裡還在跑或等著開始的動畫數、指針是否在動畫中、指針角度（-180..180 度）；
 * 色帶格子數與「已經是該站顏色」的格子數。
 */
const finaleLook = (page) =>
  page.evaluate(() => {
    const root = document.querySelector('[data-role="finale"]');
    const shown = (sel) => {
      const node = root.querySelector(sel);
      if (!node) return false;
      const cs = getComputedStyle(node);
      return cs.visibility === 'visible' && Number(cs.opacity) === 1;
    };
    const needle = root.querySelector('.needle');
    const t = getComputedStyle(needle).transform;
    const m = new DOMMatrix(t === 'none' ? '' : t);
    const probe = document.createElement('span');
    document.body.append(probe);
    const rgb = (color) => { probe.style.backgroundColor = color; return getComputedStyle(probe).backgroundColor; };
    const cells = [...root.querySelectorAll('.strata .cell')];
    const lit = cells.filter((c) => getComputedStyle(c).backgroundColor === rgb(getComputedStyle(c).getPropertyValue('--c').trim())).length;
    probe.remove();
    return {
      title: shown('[data-role="finale-title"]'),
      count: shown('[data-role="finale-count"]'),
      button: shown('[data-role="finale-story-button"]'),
      animations: root.getAnimations({ subtree: true }).length,
      needleAnimated: needle.getAnimations().length > 0,
      needleDeg: Math.round((Math.atan2(m.b, m.a) * 180) / Math.PI) + 0, // + 0：把 -0 變成 0
      cells: cells.length,
      lit,
    };
  });
/** 最後的靜止畫面：全部顯示、沒有動畫、指針停在正北、色帶每格都亮。 */
const FINALE_END = { title: true, count: true, button: true, animations: 0, needleAnimated: false, needleDeg: 0, cells: N_STOPS, lit: N_STOPS };
const expectFinaleText = async (page) => {
  assert.equal((await page.textContent('[data-role="finale-title"]')).trim(), '羅盤校準完成');
  assert.equal((await page.textContent('[data-role="finale-count"]')).trim(), `${N_STOPS} 項寶物全部收齊`);
  assert.equal((await page.textContent('[data-role="finale-story-button"]')).trim(), '讀終章');
};
/** 破關畫面：點盤面跳過動畫，再按「讀終章」進故事畫面。 */
const finaleToStory = async (page) => {
  await page.waitForSelector('[data-role="finale"]');
  await page.click('[data-role="finale-dial"]');
  await page.click('[data-role="finale-story-button"]');
  await page.waitForSelector('[data-screen="story"]');
};

// --- Task 13：版面檢查用的工具 ---
const LAYOUT_SIZES = [[360, 740], [390, 844], [430, 932]];
/** 目前畫面的版面問題：橫向捲動、太矮的觸控區。 */
const layoutProblems = (page, label) =>
  page.evaluate((lab) => {
    const out = [];
    const over = document.documentElement.scrollWidth - window.innerWidth;
    if (over > 0) out.push(`${lab}: 橫向捲動超出 ${over}px`);
    for (const n of document.querySelectorAll('button, a.btn, .option')) {
      const r = n.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue; // 隱藏的
      if (r.height < 47.5) out.push(`${lab}: 觸控區太矮 ${Math.round(r.height)}px：${n.className || n.tagName} ${n.textContent.trim().slice(0, 12)}`);
    }
    return out;
  }, label);

/** 逐一開啟各畫面狀態（每個狀態一個全新的瀏覽器），收集版面問題。 */
async function layoutRun(opts, tag) {
  const problems = [];
  const stop = (n) => DATA.stops[n];
  const states = [
    ['preflight', {}, async ({ page }) => { await page.waitForSelector('[data-screen="preflight"]'); }],
    ['preflight-inapp', { userAgent: LINE_UA }, async ({ page }) => { await page.waitForSelector('[data-role="in-app-warning"]'); }],
    ['help', {}, async ({ page }) => { await page.click('[data-role="help-link"]'); await page.waitForSelector('[data-screen="help"]'); }],
    ['seek-approach', { n: 0, m: 300 }, async ({ page }) => { await page.click('[data-role="start-button"]'); await page.waitForSelector('[data-role="distance"]'); }],
    ['seek-approach-compass', { n: 0, m: 300 }, async ({ page }) => {
      await page.click('[data-role="start-button"]');
      await page.waitForSelector('[data-role="compass-button"]');
      await page.evaluate(() => { window.__oriSeen = 0; window.addEventListener('deviceorientationabsolute', () => { window.__oriSeen += 1; }); });
      await page.click('[data-role="compass-button"]');
      await page.waitForFunction(() => window.__oriSeen > 0, null, { timeout: 1500 }).catch(() => {});
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      await page.evaluate(() => window.dispatchEvent(new DeviceOrientationEvent('deviceorientationabsolute', { alpha: 90, absolute: true })));
      await page.waitForFunction(() => document.querySelector('[data-role="arrow"] .needle *'));
    }],
    ['seek-near', { n: 0, m: 8 }, async ({ page }) => { await page.click('[data-role="start-button"]'); await page.waitForSelector('[data-role="near-hint"]'); }],
    ['seek-travel', { n: 3, m: 2500 }, async ({ page }) => { await page.click('[data-role="start-button"]'); await page.waitForSelector('[data-role="story-button"]'); }],
    ['seek-nofix', { n: 0, silent: true }, async ({ page }) => { await page.click('[data-role="start-button"]'); await page.waitForSelector('[data-role="status"]'); }],
    ['quiz', { n: 0, m: 300 }, async ({ page }) => { await page.click('[data-role="start-button"]'); await manualToQuiz(page, STOP1.id); }],
    ['quiz-wrong', { n: 0, m: 300 }, async ({ page }) => {
      await page.click('[data-role="start-button"]'); await manualToQuiz(page, STOP1.id);
      await optionFor(page, STOP1_WRONG_A).click();
    }],
    ['card', { n: 0, m: 300 }, async ({ page }) => {
      await page.click('[data-role="start-button"]'); await manualToQuiz(page, STOP1.id);
      await optionFor(page, 'stop-01.jpg').click();
      await page.waitForSelector('[data-screen="card"]');
    }],
    ['backpack-6', { n: 6, m: 2500 }, async ({ page }) => { await page.click('[data-role="start-button"]'); await page.click('[data-role="backpack-button"]'); await page.waitForSelector('[data-screen="backpack"]'); }],
    ['backpack-20', { n: 20 }, async ({ page }) => {
      await page.click('[data-role="start-button"]'); await page.waitForSelector('[data-screen="story"]');
      await page.click('[data-role="backpack-button"]'); await page.waitForSelector('[data-screen="backpack"]');
    }],
    ['pick', { n: 0, m: 300 }, async ({ page }) => { await page.click('[data-role="start-button"]'); await page.click('[data-role="manual-button"]'); await page.waitForSelector('[data-screen="pick"]'); }],
    ['story', { n: 6, m: 2500 }, async ({ page }) => { await page.click('[data-role="start-button"]'); await page.click('[data-role="story-button"]'); await page.waitForSelector('[data-screen="story"]'); }],
    ['story-complete', { n: 20 }, async ({ page }) => { await page.click('[data-role="start-button"]'); await page.waitForSelector('[data-screen="story"]'); }],
    ['finale', { n: 20 }, async ({ page }) => {
      await page.click('[data-role="start-button"]'); await page.click('[data-role="replay-finale-button"]');
      await page.waitForSelector('[data-role="finale"]');
      await page.click('[data-role="finale-dial"]'); // 跳到最後的靜止畫面再量
    }],
  ];
  for (const [name, st, go] of states) {
    const { n = 0, m, silent, ...launchOpts } = st;
    await withApp({ ...opts, ...launchOpts }, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      if (n) await seedProgress(page, n);
      if (silent) await installGeoSpy(page, { silent: true });
      // m：站在第 n+1 個寶物南方幾公尺（還沒收任何寶物時，尋寶 1 南方一定以尋寶 1 為目標）
      if (m !== undefined) { const p = southOf(stop(n), m); await setPosition(context, p.lat, p.lng, 5); }
      await open(app);
      await go(app);
      await page.waitForTimeout(300);
      problems.push(...(await layoutProblems(page, `${tag} ${name}`)));
      if (errors.length) problems.push(`${tag} ${name}: 頁面錯誤 ${errors.join(' | ')}`);
    });
  }
  return problems;
}

/** 離線測試要先等 Service Worker 接管、預快取完成。 */
async function waitOfflineReady(page) {
  await page.waitForFunction(() => navigator.serviceWorker && navigator.serviceWorker.controller);
  await page.waitForFunction(async () => (await (await import('./js/offline.js')).offlineReady()).ready === true);
}

export const scenarios = [
  {
    name: '首頁顯示標題「出發前檢查」',
    fn: () => withApp({}, async (app) => {
      await open(app);
      assert.equal(await app.page.getAttribute('[data-screen]', 'data-screen'), 'preflight');
      assert.match(await app.page.textContent('h1'), /出發前檢查/);
    }),
  },
  {
    name: 'LINE 內建瀏覽器：顯示「請改用 Safari 或 Chrome 開啟」醒目提示',
    fn: () => withApp({ userAgent: LINE_UA }, async (app) => {
      await open(app);
      const warning = app.page.locator('[data-role="in-app-warning"]');
      assert.equal(await warning.count(), 1);
      assert.ok((await warning.textContent()).includes(IN_APP_WARNING));
      assert.equal(await warning.isVisible(), true);
    }),
  },
  {
    name: '一般瀏覽器：不顯示內建瀏覽器警告',
    fn: () => withApp({}, async (app) => {
      await open(app);
      assert.equal(await app.page.locator('[data-role="in-app-warning"]').count(), 0);
      assert.ok(!(await app.page.content()).includes(IN_APP_WARNING));
    }),
  },
  {
    name: '儲存內容壞掉：頁面照常、顯示已重設提示、按鈕為「開始」',
    fn: () => withApp({}, async (app) => {
      await app.page.addInitScript((key) => {
        localStorage.setItem(key, '{not valid json');
      }, STORAGE_KEY);
      await open(app);
      const notice = app.page.locator('[data-role="storage-notice"]');
      assert.equal(await notice.count(), 1);
      assert.match(await notice.textContent(), /重新開始/);
      assert.equal((await app.page.textContent('[data-role="start-button"]')).trim(), '開始');
    }),
  },
  {
    name: '已有 3 張卡的進度：按鈕為「繼續」，且沒有重設提示',
    fn: () => withApp({}, async (app) => {
      await app.page.addInitScript((key) => {
        localStorage.setItem(key, JSON.stringify({ version: 1, collected: [1, 2, 3] }));
      }, STORAGE_KEY);
      await open(app);
      assert.equal((await app.page.textContent('[data-role="start-button"]')).trim(), '繼續');
      assert.equal(await app.page.locator('[data-role="storage-notice"]').count(), 0);
    }),
  },
  {
    name: '說明頁可進入並可返回出發前檢查',
    fn: () => withApp({}, async (app) => {
      await open(app);
      await app.page.click('[data-role="help-link"]');
      await app.page.waitForSelector('[data-screen="help"]');
      const text = await app.page.textContent('[data-screen="help"]');
      assert.match(text, /離線地圖/);
      assert.match(text, /加到主畫面/);
      // iPhone：加到主畫面之後要在 Wi-Fi 下再從圖示打開一次、比對版本，之後一律用圖示（很可能和 Safari 的儲存分開）
      assert.match(text, /從主畫面上的圖示打開一次/);
      assert.match(text, /在有 Wi-Fi 的地方/);
      assert.match(text, /一律用主畫面上的圖示打開/);
      assert.match(text, /很可能把 Safari 和主畫面圖示的資料分開存/);
      await app.page.click('[data-role="back"]');
      await app.page.waitForSelector('[data-screen="preflight"]');
    }),
  },
  {
    name: '儲存空間無法使用（存取丟錯）：頁面照常、顯示提示、按鈕為「開始」',
    fn: () => withApp({}, async (app) => {
      await app.page.addInitScript(() => {
        Object.defineProperty(window, 'localStorage', {
          get() { throw new DOMException('denied', 'SecurityError'); },
        });
      });
      await open(app);
      assert.equal(await app.page.locator('[data-role="storage-notice"]').count(), 1);
      assert.equal((await app.page.textContent('[data-role="start-button"]')).trim(), '開始');
    }),
  },
  {
    name: '離線：第一次載入後 Service Worker 接管，離線重新整理仍可用、照片可取得、顯示版本與「離線資料已存好」',
    fn: () => withApp({}, async (app) => {
      const { page, context, server } = app;
      await open(app);
      await page.waitForFunction(() => navigator.serviceWorker && navigator.serviceWorker.controller);
      const ready = await page.evaluate(async () => (await import('./js/offline.js')).offlineReady());
      assert.equal(ready.ready, true);
      assert.ok(ready.total > 40, `預快取檔案數太少：${ready.total}`);
      assert.equal(ready.cached, ready.total);
      assert.match(ready.version, /^[0-9a-f]{8}$/);

      await context.setOffline(true);
      await page.reload();
      await page.waitForSelector('[data-screen="preflight"]');
      assert.match(await page.textContent('h1'), /出發前檢查/);
      const status = await page.evaluate(async () => (await fetch('images/stop-01.jpg')).status);
      assert.equal(status, 200);
      // 一張沒進清單的圖：離線時不該憑空出現
      const missing = await page.evaluate(async () => {
        try { return (await fetch('images/not-there.jpg')).status; } catch { return 'network-error'; }
      });
      assert.notEqual(missing, 200);

      const panel = page.locator('[data-role="offline-status"]');
      await page.waitForFunction(
        () => document.querySelector('[data-role="offline-status"]')?.textContent.includes('離線資料已存好'));
      assert.match(await panel.textContent(), new RegExp(`版本 ${ready.version}`));
      // 離線時，沒有新版本與更新按鈕
      assert.equal(await page.locator('[data-role="update-button"]').count(), 0);
      assert.ok(server.url);
    }),
  },
  {
    name: '離線：沒有進清單的路徑（含網址帶參數的入口）離線時仍回到出發前檢查',
    fn: () => withApp({}, async (app) => {
      const { page, context, server } = app;
      await open(app);
      await page.waitForFunction(() => navigator.serviceWorker && navigator.serviceWorker.controller);
      await page.waitForFunction(
        () => document.querySelector('[data-role="offline-status"]')?.textContent.includes('離線資料已存好'));
      await context.setOffline(true);
      await page.goto(`${server.url}?from=line`);
      await page.waitForSelector('[data-screen="preflight"]');
      await page.goto(`${server.url}index.html`);
      await page.waitForSelector('[data-screen="preflight"]');
    }),
  },
  {
    name: '發布新版：出現「有新版本」與「更新」，按了才換版，舊快取被清掉',
    fn: async () => {
      const NEW = 'bbbbbbbb';
      let published = false;
      const respond = (rel, body) => {
        if (!published) return undefined;
        if (rel === '/sw.js') {
          return Buffer.from(body.toString('utf8').replace(/^const VERSION = '[^']*';$/m, `const VERSION = '${NEW}';`));
        }
        if (rel === '/precache.json') {
          return Buffer.from(JSON.stringify({ ...JSON.parse(body.toString('utf8')), version: NEW }));
        }
        return undefined;
      };
      await withApp({ respond }, async (app) => {
        const { page } = app;
        await open(app);
        await page.waitForFunction(() => navigator.serviceWorker && navigator.serviceWorker.controller);
        await page.waitForFunction(
          () => document.querySelector('[data-role="offline-status"]')?.textContent.includes('離線資料已存好'));
        const oldVersion = (await page.textContent('[data-role="offline-status"]')).match(/版本 ([0-9a-f]{8})/)[1];
        assert.notEqual(oldVersion, NEW);
        assert.equal(await page.locator('[data-role="update-button"]').count(), 0);

        published = true;
        await page.evaluate(async () => {
          const reg = await navigator.serviceWorker.getRegistration();
          await reg.update();
        });
        await page.waitForSelector('[data-role="update-button"]', { timeout: 15000 });
        const panelText = await page.textContent('[data-role="offline-status"]');
        assert.match(panelText, /有新版本/);
        // 新版只是在等待：目前仍是舊版，沒有自動換
        assert.match(panelText, new RegExp(`版本 ${oldVersion}`));
        const keys = await page.evaluate(() => caches.keys());
        assert.deepEqual(keys.filter((k) => k.startsWith('geo-')).sort(), [`geo-${NEW}`, `geo-${oldVersion}`].sort());

        await page.click('[data-role="update-button"]');
        await page.waitForFunction(
          (v) => document.querySelector('[data-role="offline-status"]')?.textContent.includes(`版本 ${v}`),
          NEW, { timeout: 15000 });
        assert.equal(await page.locator('[data-role="update-button"]').count(), 0);
        const after = await page.evaluate(() => caches.keys());
        assert.deepEqual(after.filter((k) => k.startsWith('geo-')), [`geo-${NEW}`]);
      });
    },
  },
  {
    name: '新版已在等待時重新開啟頁面：離線資料查詢進行中才註冊完成，仍要出現「有新版本」與「更新」',
    fn: async () => {
      const NEW = 'cccccccc';
      let published = false;
      const respond = (rel, body) => {
        if (!published) return undefined;
        if (rel === '/sw.js') {
          return Buffer.from(body.toString('utf8').replace(/^const VERSION = '[^']*';$/m, `const VERSION = '${NEW}';`));
        }
        if (rel === '/precache.json') {
          return Buffer.from(JSON.stringify({ ...JSON.parse(body.toString('utf8')), version: NEW }));
        }
        return undefined;
      };
      await withApp({ respond }, async (app) => {
        const { page } = app;
        // 讓頁面讀 precache.json 慢一點：第一次離線查詢還在進行時，register() 就會完成並通知狀態變化
        await page.addInitScript(() => {
          const realFetch = window.fetch.bind(window);
          window.fetch = async (input, init) => {
            const url = typeof input === 'string' ? input : (input.url || String(input));
            if (url.includes('precache.json')) await new Promise((r) => setTimeout(r, 700));
            return realFetch(input, init);
          };
        });
        await open(app);
        await page.waitForFunction(() => navigator.serviceWorker && navigator.serviceWorker.controller);
        await page.waitForFunction(
          () => document.querySelector('[data-role="offline-status"]')?.textContent.includes('離線資料已存好'));
        published = true;
        await page.evaluate(async () => {
          const reg = await navigator.serviceWorker.getRegistration();
          await reg.update();
        });
        await page.waitForFunction(async () => {
          const reg = await navigator.serviceWorker.getRegistration();
          return Boolean(reg.waiting);
        }, undefined, { timeout: 15000 });

        // 重新開啟：這一次載入一開始就已經有等待中的新版
        await page.reload();
        await page.waitForSelector('[data-screen="preflight"]');
        await page.waitForSelector('[data-role="update-button"]', { timeout: 5000 });
        assert.match(await page.textContent('[data-role="offline-status"]'), /有新版本/);
      });
    },
  },
  {
    name: '清單裡有檔案抓不到：安裝失敗、不留下只存一半的快取，檢查頁不說「已存好」',
    fn: () => {
      const respond = (rel, body) => {
        if (rel !== '/precache.json') return undefined;
        const m = JSON.parse(body.toString('utf8'));
        m.files.push('images/does-not-exist.jpg');
        return Buffer.from(JSON.stringify(m));
      };
      return withApp({ respond }, async (app) => {
        const { page } = app;
        await open(app);
        await page.waitForFunction(
          () => document.querySelector('[data-role="offline-status"]')?.textContent.includes('存放時出了問題'));
        const text = await page.textContent('[data-role="offline-status"]');
        assert.match(text, /尚未存好/);
        assert.ok(!text.includes('離線資料已存好'));
        assert.deepEqual((await page.evaluate(() => caches.keys())).filter((k) => k.startsWith('geo-')), []);
        assert.equal(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)), false);
        // 沒有 Service Worker 也要能繼續
        assert.equal((await page.textContent('[data-role="start-button"]')).trim(), '開始');
      });
    },
  },
  {
    name: '沒有 Service Worker 的環境：頁面照常，離線區塊說明不能離線並告訴學生怎麼辦',
    fn: () => withApp({}, async (app) => {
      await app.page.addInitScript(() => {
        delete Navigator.prototype.serviceWorker;
      });
      const errors = [];
      app.page.on('pageerror', (e) => errors.push(String(e)));
      await open(app);
      const text = await app.page.textContent('[data-role="offline-status"]');
      assert.match(text, /不能|無法/);
      assert.match(text, /Safari|Chrome/);
      assert.equal((await app.page.textContent('[data-role="start-button"]')).trim(), '開始');
      await app.page.click('[data-role="help-link"]');
      await app.page.waitForSelector('[data-screen="help"]');
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: 'Service Worker 被瀏覽器封鎖（註冊失敗）：頁面照常，離線區塊說明不能離線',
    fn: () => withApp({ serviceWorkers: 'block' }, async (app) => {
      const errors = [];
      app.page.on('pageerror', (e) => errors.push(String(e)));
      await open(app);
      await app.page.waitForFunction(
        () => /不能|無法/.test(document.querySelector('[data-role="offline-status"]')?.textContent || ''));
      assert.equal((await app.page.textContent('[data-role="start-button"]')).trim(), '開始');
      assert.deepEqual(errors, []);
    }),
  },

  // ---------- Task 7：定位、羅盤與尋寶畫面 ----------
  {
    name: '尋寶畫面：離目標約 3 公里（車上模式）→「下一站」與公里距離、有三個按鈕、沒有箭頭',
    fn: () => withApp({}, async (app) => {
      const p = southOf(STOP1, 3000);
      await app.context.setGeolocation({ latitude: p.lat, longitude: p.lng, accuracy: 5 });
      await enterSeek(app);
      await app.page.waitForSelector('[data-screen="seek"] [data-role="distance"]');
      const text = await seekText(app.page);
      assert.match(text, /下一站：北關海潮公園/);
      assert.match(await distanceText(app.page), /公里$/);
      assert.equal(await app.page.locator('[data-role="arrow"]').count(), 0);
      assert.match(text, /讀故事/);
      assert.match(text, /打開背包/);
      assert.match(text, /在 Google 地圖看位置/);
      // 車上模式沒有「直接答題」按鈕
      assert.equal(await app.page.locator('[data-role="manual-button"]').count(), 0);
      assert.equal(await stopTitle(app.page), titleOf(expectTarget([], p)));
    }),
  },
  {
    name: '尋寶畫面：約 300 公尺（走近）顯示公尺距離、沒有「很近了」；約 8 公尺出現「很近了，抬頭看看四周」',
    fn: () => withApp({}, async (app) => {
      await placeSouth(app.context, 300);
      await enterSeek(app);
      await app.page.waitForSelector('[data-role="distance"]');
      assert.match(await distanceText(app.page), /公尺$/);
      assert.ok(!(await seekText(app.page)).includes('很近了'));
      // 走近模式有「直接答題」，盤面是暗的、沒有箭頭（羅盤還沒開）
      assert.equal(await app.page.locator('[data-role="manual-button"]').count(), 1);
      await expectDialNoDirection(app.page);

      await placeSouth(app.context, 8);
      await app.page.waitForFunction(() => document.querySelector('[data-screen="seek"]')?.textContent.includes('很近了'));
      assert.ok((await seekText(app.page)).includes('很近了，抬頭看看四周'));
      assert.equal(await app.page.locator('[data-role="manual-button"]').count(), 1);
    }),
  },
  {
    name: '尋寶畫面：走進 5 公尺內 → 進入答題畫面（go quiz，stopId 1）；離開後的定位更新不會再觸發切換',
    fn: () => withApp({}, async (app) => {
      const { page, context } = app;
      await installGeoSpy(page);
      await placeSouth(context, 300);
      await enterSeek(app);
      await page.waitForSelector('[data-role="distance"]');
      await setPosition(context, STOP1.lat, STOP1.lng, 5);
      await page.waitForSelector('[data-screen="quiz"]');
      assert.deepEqual(await page.evaluate(() => window.__quizCalls), [{ stopId: 1 }]);
      // 答題中位置飄走、又飄回來：不會再呼叫 go
      const before = await page.evaluate(() => window.__geo.fixes);
      await placeSouth(context, 400);
      await page.waitForFunction((n) => window.__geo.fixes > n, before);
      await setPosition(context, STOP1.lat, STOP1.lng, 6);
      await page.waitForFunction((n) => window.__geo.fixes > n + 1, before);
      assert.deepEqual(await page.evaluate(() => window.__quizCalls), [{ stopId: 1 }]);
      assert.equal(await page.getAttribute('[data-screen]', 'data-screen'), 'quiz');
    }),
  },
  {
    name: '尋寶畫面：定位一直沒回傳 →「定位中…請走到開闊處」、不顯示距離、可按「GPS 卡住了？直接答題」',
    fn: () => withApp({}, async (app) => {
      const { page } = app;
      await installGeoSpy(page, { silent: true });
      await enterSeek(app);
      const text = await seekText(page);
      assert.ok(text.includes('定位中…請走到開闊處'));
      assert.equal(await page.locator('[data-role="distance"]').count(), 0);
      assert.ok(!/\d\s*公(里|尺)/.test(text));
      assert.equal(await page.locator('[data-role="arrow"]').count(), 0);
      assert.equal(await page.locator('a[data-role="maps-link"]').count(), 1);
      await manualToQuiz(page, expectFallback([]).id);
      assert.deepEqual(await page.evaluate(() => window.__quizCalls), [{ stopId: expectFallback([]).id, manual: true }]);
    }),
  },
  {
    name: '尋寶畫面：定位權限被拒絕 → 白話說明、不當機、仍可按「GPS 卡住了？直接答題」進入答題',
    fn: () => withApp({ permissions: [] }, async (app) => {
      const { page } = app;
      const errors = seekHasNoErrors(page);
      await enterSeek(app);
      await page.waitForFunction(() => document.querySelector('[data-screen="seek"]')?.textContent.includes('允許'));
      const text = await seekText(page);
      assert.match(text, /定位/);
      assert.match(text, /設定/);
      assert.equal(await page.locator('[data-role="distance"]').count(), 0);
      assert.match(await page.textContent('[data-role="manual-button"]'), /GPS 卡住了？直接答題/);
      await manualToQuiz(page, expectFallback([]).id);
      assert.deepEqual(await page.evaluate(() => window.__quizCalls), [{ stopId: expectFallback([]).id, manual: true }]);
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '尋寶畫面：走近模式按「GPS 卡住了？直接答題」→ 答題畫面（manual:true）',
    fn: () => withApp({}, async (app) => {
      await placeSouth(app.context, 300);
      await enterSeek(app);
      await app.page.waitForSelector('[data-role="distance"]');
      await manualToQuiz(app.page, expectTarget([], southOf(STOP1, 300)).id);
      const want = expectTarget([], southOf(STOP1, 300));
      assert.deepEqual(await app.page.evaluate(() => window.__quizCalls), [{ stopId: want.id, manual: true }]);
    }),
  },
  {
    name: '尋寶畫面：螢幕鎖定後喚醒（visibilitychange hidden→visible）清掉舊監聽、重新監聽，之後的位置更新仍會更新畫面',
    fn: () => withApp({}, async (app) => {
      const { page, context } = app;
      await installGeoSpy(page);
      await placeSouth(context, 3000);
      await enterSeek(app);
      await page.waitForSelector('[data-role="distance"]');
      assert.match(await distanceText(page), /公里$/);
      assert.equal(await page.evaluate(() => window.__geo.started), 1);

      await setVisibility(page, 'hidden');
      assert.equal(await page.evaluate(() => window.__geo.started), 1, 'hidden 時不該重開監聽');
      await setVisibility(page, 'visible');
      const geo = await page.evaluate(() => window.__geo);
      assert.equal(geo.started, 2);
      assert.equal(geo.cleared.length, 1);

      await placeSouth(context, 300);
      await page.waitForFunction(() => /公尺$/.test(document.querySelector('[data-role="distance"]')?.textContent.trim() || ''));
      assert.ok(!(await distanceText(page)).endsWith('公里'));
    }),
  },
  {
    name: '尋寶畫面：Google 地圖連結 href 等於 mapsUrl(目標寶物)、新分頁開啟；畫面不出現教師版主題',
    fn: () => withApp({}, async (app) => {
      const { page, context } = app;
      const far = expectTarget([], southOf(STOP1, 3000));
      const near = expectTarget([], southOf(STOP1, 300), far.id);
      await placeSouth(context, 3000);
      await enterSeek(app);
      await page.waitForSelector('[data-role="distance"]');
      const link = page.locator('a[data-role="maps-link"]');
      assert.equal(await link.getAttribute('href'), mapsUrl(far));
      assert.equal(await link.getAttribute('target'), '_blank');
      assert.match(await link.getAttribute('rel'), /noopener/);
      assert.ok(!(await page.content()).includes(far.topic));
      // 走近模式也一樣
      await placeSouth(context, 300);
      await page.waitForFunction(() => /公尺$/.test(document.querySelector('[data-role="distance"]')?.textContent.trim() || ''));
      assert.equal(await page.locator('a[data-role="maps-link"]').getAttribute('href'), mapsUrl(near));
      assert.ok(!(await page.content()).includes(near.topic));
    }),
  },
  {
    name: '尋寶畫面：車上模式節流——同為車上模式時，10 秒後的新位置不重畫；滿 60 秒才更新；模式一變立刻更新',
    fn: () => withApp({}, async (app) => {
      const { page, context } = app;
      await page.clock.install();
      await installGeoSpy(page);
      await placeSouth(context, 3000);
      await enterSeek(app);
      await page.waitForSelector('[data-role="distance"]');
      assert.match(await distanceText(page), /3\.0 公里$/);
      const fixes = await page.evaluate(() => window.__geo.fixes);

      await placeSouth(context, 2000); // 仍是車上模式
      await page.waitForFunction((n) => window.__geo.fixes > n, fixes);
      await page.clock.fastForward(10_000);
      await page.waitForTimeout(200);
      assert.match(await distanceText(page), /3\.0 公里$/, '10 秒內不該重畫');

      await page.clock.fastForward(55_000); // 累計 65 秒：補畫最新位置
      await page.waitForFunction(() => /2\.0 公里$/.test(document.querySelector('[data-role="distance"]')?.textContent.trim() || ''));

      // 模式改變（車上 → 走近）不受節流
      const fixes2 = await page.evaluate(() => window.__geo.fixes);
      await placeSouth(context, 300);
      await page.waitForFunction((n) => window.__geo.fixes > n, fixes2);
      await page.waitForFunction(() => /公尺$/.test(document.querySelector('[data-role="distance"]')?.textContent.trim() || ''));
    }),
  },
  {
    name: '尋寶畫面：走近模式沒開羅盤時顯示距離、「開啟方向箭頭」按鈕與「邊走邊看距離變小還是變大」',
    fn: () => withApp({}, async (app) => {
      await placeSouth(app.context, 300);
      await enterSeek(app);
      await app.page.waitForSelector('[data-role="distance"]');
      const text = await seekText(app.page);
      assert.match(text, /邊走邊看距離變小還是變大/);
      assert.match(await app.page.textContent('[data-role="compass-button"]'), /開啟方向箭頭/);
      await expectDialNoDirection(app.page);
    }),
  },
  {
    name: '尋寶畫面：按「開啟方向箭頭」後，依手機朝向旋轉箭頭（人在目標北方、目標在正南，手機朝西 → 順時針 270 度）；沒有朝向時退回只顯示距離',
    fn: () => withApp({}, async (app) => {
      const { page, context } = app;
      // 尋寶 2 是北關最北邊的寶物：站在它北方 300 公尺，最近的寶物就是它
      const p = northOf(stopById(2), 300);
      await setPosition(context, p.lat, p.lng, 5);
      await enterSeek(app);
      await page.waitForSelector('[data-role="distance"]');
      await page.click('[data-role="compass-button"]');
      await page.waitForSelector('[data-role="compass-button"]', { state: 'detached' });
      // 還沒有任何朝向資料：盤面是暗的、沒有方向，仍可靠距離判斷
      await expectDialNoDirection(page);
      assert.match(await seekText(page), /邊走邊看距離變小還是變大/);
      // 人在目標北方 300 公尺，所以目標在正南（方位 180）；alpha 90 的絕對事件 = 朝向 270（西）
      // 箭頭角 = 180 - 270 = -90 → 270 度（向左轉）
      // 事件處理是同步的，所以在同一次 evaluate 裡讀取結果（瀏覽器自己也可能補送一個 alpha 為 null 的事件）
      const shown = await page.evaluate(() => {
        window.dispatchEvent(new DeviceOrientationEvent('deviceorientationabsolute', { alpha: 90, absolute: true }));
        const arrow = document.querySelector('[data-role="arrow"] .needle');
        return { style: arrow?.getAttribute('style'), hintHidden: document.querySelector('[data-role="compass-hint"]').hidden };
      });
      assert.match(shown.style, /rotate\(270deg\)/);
      assert.equal(shown.hintHidden, true);
      // 朝向資料失效（null）：箭頭收起、回到只顯示距離
      await page.evaluate(() =>
        window.dispatchEvent(new DeviceOrientationEvent('deviceorientationabsolute', { alpha: null, absolute: true })));
      await page.waitForFunction(() => document.querySelector('[data-role="arrow"].dim'));
      await expectDialNoDirection(page);
      assert.equal(await page.locator('[data-role="compass-hint"]').isVisible(), true);
    }),
  },
  {
    name: '尋寶畫面：箭頭跨過北方（359 -> 1 度）時連續旋轉（+2 度、不倒轉 358 度），且 10 Hz 內的小變化延後補畫',
    fn: () => withApp({}, async (app) => {
      const { page, context } = app;
      // 尋寶 2 是北關最北邊的寶物：站在它北方 300 公尺，最近的寶物就是它
      const p = northOf(stopById(2), 300); // 目標在正南（方位 180）：箭頭角 = 180 - 朝向，alpha 179 -> 359 度，alpha 181 -> 1 度
      await setPosition(context, p.lat, p.lng, 5);
      await enterSeek(app);
      await page.waitForSelector('[data-role="distance"]');
      // 在開羅盤之前先放一個計數器：瀏覽器自己可能補送一個 alpha 為 null 的事件，
      // 以「看到它了」當條件，不靠固定等多久。（羅盤的監聽器在點擊之後才掛上，同一個事件裡排在計數器之後）
      await page.evaluate(() => {
        window.__oriSeen = 0;
        window.addEventListener('deviceorientationabsolute', () => { window.__oriSeen += 1; });
      });
      await page.click('[data-role="compass-button"]');
      await page.waitForSelector('[data-role="compass-button"]', { state: 'detached' });
      // 最多等 1.5 秒讓瀏覽器自己的那一個事件過去；沒送的話就不用等（這個瀏覽器有些版本不會補送）
      await page.waitForFunction(() => window.__oriSeen > 0, null, { timeout: 1500 }).catch(() => {});
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const send = (alpha) => page.evaluate((a) => {
        window.dispatchEvent(new DeviceOrientationEvent('deviceorientationabsolute', { alpha: a, absolute: true }));
        return document.querySelector('[data-role="arrow"] .needle')?.getAttribute('style') ?? null;
      }, alpha);
      assert.match(await send(179), /rotate\(359deg\)/);
      await page.waitForTimeout(150);
      assert.match(await send(181), /rotate\(361deg\)/, '跨過北方應連續（361），不是倒轉成 1');
      await page.waitForTimeout(150);
      // 10 Hz 節流：179 與 177 放在同一個 evaluate 裡送出（同一個 tick），第二個一定落在 100 ms 內，
      // 不會因為兩次來回之間機器忙而超過 100 ms；177 先不寫，之後補畫最新值
      const pair = await page.evaluate(() => {
        const fire = (a) => {
          window.dispatchEvent(new DeviceOrientationEvent('deviceorientationabsolute', { alpha: a, absolute: true }));
          return document.querySelector('[data-role="arrow"] .needle')?.getAttribute('style') ?? null;
        };
        return [fire(179), fire(177)];
      });
      assert.match(pair[0], /rotate\(359deg\)/, '反方向跨回來應連續（359）');
      assert.match(pair[1], /rotate\(359deg\)/, '節流：同一個 tick 的第二個變化先不寫');
      await page.waitForFunction(() => /rotate\(357deg\)/.test(document.querySelector('[data-role="arrow"] .needle')?.getAttribute('style') || ''));
    }),
  },
  {
    name: '尋寶畫面：定位不準（誤差 100 公尺）→ 顯示「定位不準，請走到開闊處，或按『直接答題』」；誤差變小後收起',
    fn: () => withApp({}, async (app) => {
      const { page, context } = app;
      await placeSouth(context, 300, 100);
      await enterSeek(app);
      await page.waitForSelector('[data-role="distance"]');
      const notice = page.locator('[data-role="poor-accuracy"]');
      assert.equal(await notice.isVisible(), true);
      assert.equal((await notice.textContent()).trim(), "定位不準，請走到開闊處，或按『直接答題』");
      await placeSouth(context, 280, 5);
      await page.waitForFunction(() => document.querySelector('[data-role="poor-accuracy"]')?.hidden === true);
    }),
  },
  {
    name: '尋寶畫面：20 個定點都領完了 → 按「開始」直接進故事畫面（含結尾），不當機',
    fn: () => withApp(STORYFILL, async (app) => {
      const { page } = app;
      const errors = seekHasNoErrors(page);
      await seedProgress(page, 20);
      await open(app);
      await page.click('[data-role="start-button"]');
      await page.waitForSelector('[data-screen="story"]');
      assert.ok((await page.textContent('[data-screen="story"]')).includes(ENDING));
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '出發前檢查：定位權限已允許 → 顯示「定位可用」，只問一次、不留下持續監聽',
    fn: () => withApp({}, async (app) => {
      const { page, context } = app;
      await installGeoSpy(page);
      await placeSouth(context, 300);
      await open(app);
      await page.waitForFunction(() => document.querySelector('[data-role="geolocation-status"]')?.textContent.includes('定位可用'));
      await page.waitForTimeout(300);
      const geo = await page.evaluate(() => window.__geo);
      assert.equal(geo.one, 1);
      assert.equal(geo.started, 0);
    }),
  },
  {
    name: '出發前檢查：定位權限被拒絕 → 顯示「定位被拒絕，請到手機設定允許定位」',
    fn: () => withApp({ permissions: [] }, async (app) => {
      await open(app);
      await app.page.waitForFunction(
        () => document.querySelector('[data-role="geolocation-status"]')?.textContent.includes('定位被拒絕，請到手機設定允許定位'));
    }),
  },
  {
    name: '路由：不存在的畫面名稱（constructor、__proto__、toString、hasOwnProperty）回 false，不丟錯、畫面不變',
    fn: () => withApp({}, async (app) => {
      const { page } = app;
      const errors = seekHasNoErrors(page);
      await open(app);
      await installCtxProbe(page);
      const results = await page.evaluate(() =>
        ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'nope'].map((n) => window.__ctx.go(n)));
      assert.deepEqual(results, [false, false, false, false, false]);
      assert.equal(await page.getAttribute('[data-screen]', 'data-screen'), 'help');
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '路由：mount 裡同步呼叫 go 時，內層畫面是目前畫面並擁有自己的清理；外層清理只呼叫一次，內層離開時才呼叫內層清理',
    fn: () => withApp({}, async (app) => {
      const { page } = app;
      await open(app);
      await installCtxProbe(page);
      await page.evaluate(async () => {
        const { registerScreen } = await import('./js/app.js');
        window.__log = [];
        registerScreen('outer', {
          mount(root, ctx) {
            window.__log.push('mount outer');
            ctx.go('inner');
            return () => window.__log.push('cleanup outer');
          },
        });
        registerScreen('inner', {
          mount() {
            window.__log.push('mount inner');
            return () => window.__log.push('cleanup inner');
          },
        });
      });
      await page.evaluate(() => window.__ctx.go('outer'));
      assert.equal(await page.getAttribute('[data-screen]', 'data-screen'), 'inner');
      assert.deepEqual(await page.evaluate(() => window.__log), ['mount outer', 'mount inner', 'cleanup outer']);
      await page.evaluate(() => window.__ctx.go('preflight'));
      assert.deepEqual(await page.evaluate(() => window.__log),
        ['mount outer', 'mount inner', 'cleanup outer', 'cleanup inner']);
      await page.evaluate(() => window.__ctx.go('help'));
      assert.deepEqual(await page.evaluate(() => window.__log),
        ['mount outer', 'mount inner', 'cleanup outer', 'cleanup inner'], '清理不能重複呼叫');
    }),
  },
  {
    name: '路由：離開的畫面清理函式丟錯，go 照樣切換、不中斷',
    fn: () => withApp({}, async (app) => {
      const { page } = app;
      const errors = seekHasNoErrors(page);
      await open(app);
      await installCtxProbe(page);
      await page.evaluate(async () => {
        const { registerScreen } = await import('./js/app.js');
        registerScreen('bad', { mount() { return () => { throw new Error('cleanup boom'); }; } });
      });
      await page.evaluate(() => window.__ctx.go('bad'));
      assert.equal(await page.getAttribute('[data-screen]', 'data-screen'), 'bad');
      const ok = await page.evaluate(() => window.__ctx.go('preflight'));
      assert.equal(ok, true);
      assert.equal(await page.getAttribute('[data-screen]', 'data-screen'), 'preflight');
      assert.deepEqual(errors, []);
    }),
  },

  // ================= Task 8：比對題與寶物卡 =================
  {
    name: '答題：位置到尋寶 1 → 真的答題畫面：題目、標題「地點名　尋寶 1」、有且僅有 3 張選項照片（alt 選項 1/2/3、圖片載入）、不出現教師版主題',
    fn: () => withApp(FILLED, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      await setPosition(context, STOP1.lat, STOP1.lng, 5);
      await enterSeek(app);
      await page.waitForSelector('[data-screen="quiz"]');
      assert.equal(await page.locator('[data-screen="quiz"] [data-role="option"]').count(), 3);
      // 3 顆選項按鈕 + 1 顆「回尋寶」
      assert.equal(await page.locator('[data-screen="quiz"] button').count(), 4);
      assert.equal(await page.locator('[data-screen="quiz"] button img').count(), 3);
      assert.deepEqual(await page.locator('[data-screen="quiz"] button img').evaluateAll((a) => a.map((i) => i.alt)),
        ['選項 1', '選項 2', '選項 3']);
      const srcs = await page.locator('[data-screen="quiz"] button img').evaluateAll((a) => a.map((i) => i.getAttribute('src')));
      assert.deepEqual([...srcs].sort(), [STOP1.photo, ...STOP1.distractors].map((f) => `images/${f}`).sort());
      assert.equal((await page.textContent('[data-role="question"]')).trim(), STOP1_Q);
      assert.equal(await stopTitle(page), '北關海潮公園　尋寶 1');
      assert.ok(!(await page.textContent('[data-screen="quiz"]')).includes(STOP1.topic), '答題畫面不能出現教師版主題');
      assert.equal(await page.locator('[data-role="manual-note"]').count(), 0);
      assert.equal(await page.locator('[data-role="hint"]:visible').count(), 0, '還沒答錯，不顯示提示');
      await page.waitForFunction(() =>
        [...document.querySelectorAll('[data-screen="quiz"] button img')].every((i) => i.complete && i.naturalWidth > 0));
      // 照片完整顯示（直式照片不被裁掉）；圖片本身不接收觸控（長按不會露出 stop-NN.jpg 網址），點擊仍由按鈕接收
      const imgStyles = await page.locator('[data-screen="quiz"] [data-role="option"] img').evaluateAll((a) =>
        a.map((i) => { const c = getComputedStyle(i); return { fit: c.objectFit, events: c.pointerEvents, select: c.userSelect }; }));
      assert.equal(imgStyles.length, 3);
      for (const st of imgStyles) {
        assert.equal(st.fit, 'contain', '答題照片不可裁切');
        assert.equal(st.events, 'none', '答題照片不接收觸控');
        assert.equal(st.select, 'none');
      }
      // 答錯提示（隱藏中）在題目與選項之間：DOM 順序在選項清單之前
      const hintBeforeOptions = await page.evaluate(() => {
        const hint = document.querySelector('[data-screen="quiz"] [data-role="hint"]');
        const list = document.querySelector('[data-screen="quiz"] .options');
        const q = document.querySelector('[data-screen="quiz"] [data-role="question"]');
        return Boolean(q.compareDocumentPosition(hint) & Node.DOCUMENT_POSITION_FOLLOWING)
          && Boolean(hint.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING)
          && hint.getAttribute('role') === 'status';
      });
      assert.equal(hintBeforeOptions, true, '提示要放在題目與選項之間，且保留 role=status');
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '答題：答錯 → 提示出現、該選項 disabled 並變灰、其他選項仍可選、還沒領卡；再答對 → 寶物卡顯示教師版主題、卡片說明、故事片段、照片、「收進背包」',
    fn: () => withApp(FILLED, async (app) => {
      const { page, context } = app;
      await setPosition(context, STOP1.lat, STOP1.lng, 5);
      await enterSeek(app);
      await page.waitForSelector('[data-screen="quiz"]');
      const wrong = optionFor(page, STOP1_WRONG_A);
      await wrong.click();
      assert.equal((await page.textContent('[data-role="hint"]')).trim(), STOP1_HINT);
      assert.equal(await page.isVisible('[data-role="hint"]'), true);
      assert.equal(await wrong.isDisabled(), true);
      assert.equal(await wrong.evaluate((b) => b.classList.contains('wrong')), true);
      assert.equal(await optionFor(page, STOP1_WRONG_B).isDisabled(), false);
      assert.equal(await optionFor(page, 'stop-01.jpg').isDisabled(), false);
      assert.equal(await readProgress(page), null, '還沒答對，不可領卡');
      await optionFor(page, 'stop-01.jpg').click();
      await page.waitForSelector('[data-screen="card"]');
      assert.equal((await page.textContent('[data-role="card-topic"]')).trim(), STOP1.topic);
      assert.equal((await page.textContent('[data-role="card-text"]')).trim(), '卡片說明1');
      assert.equal((await page.textContent('[data-role="story-fragment"]')).trim(), '故事片段1');
      assert.equal(await page.getAttribute('[data-role="card-photo"]', 'src'), 'images/stop-01.jpg');
      assert.equal(await page.locator('[data-role="card-photo"]').evaluate((i) => getComputedStyle(i).objectFit), 'contain', '卡片照片不可裁切');
      assert.equal((await page.textContent('[data-role="collect-button"]')).trim(), '收進背包');
      assert.deepEqual(await readProgress(page), { version: 1, collected: [1] });
    }),
  },
  {
    name: '答題：兩個錯誤選項都按過 → 剩下唯一可按的是正確選項；每次開題選項順序隨機（重複開題出現不只一種排列）',
    fn: () => withApp(FILLED, async (app) => {
      const { page } = app;
      await open(app);
      await installCtxProbe(page);
      await page.evaluate(() => window.__ctx.go('quiz', { stopId: 1, manual: true }));
      await page.waitForSelector('[data-screen="quiz"]');
      await optionFor(page, STOP1_WRONG_A).click();
      await optionFor(page, STOP1_WRONG_B).click();
      const enabled = await page.locator('[data-screen="quiz"] [data-role="option"]:not([disabled]) img')
        .evaluateAll((a) => a.map((i) => i.getAttribute('src')));
      assert.deepEqual(enabled, ['images/stop-01.jpg']);
      const orders = new Set();
      for (let i = 0; i < 15; i += 1) {
        await page.evaluate(() => window.__ctx.go('quiz', { stopId: 1, manual: true }));
        orders.add((await page.locator('[data-screen="quiz"] img').evaluateAll((a) => a.map((x) => x.getAttribute('src')))).join('|'));
      }
      assert.ok(orders.size > 1, `15 次開題排列都一樣：${[...orders]}`);
    }),
  },
  {
    name: '答題：連點正確選項兩次（dblclick）與同一瞬間兩次 click（含已脫離畫面的舊按鈕）→ 只領 1 張；回尋寶後目標照新規則（站在尋寶 1 上 → 最近的尋寶 7）',
    fn: () => withApp(FILLED, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      await setPosition(context, STOP1.lat, STOP1.lng, 5);
      await enterSeek(app);
      await page.waitForSelector('[data-screen="quiz"]');
      await optionFor(page, 'stop-01.jpg').dblclick();
      await page.waitForSelector('[data-screen="card"], [data-screen="seek"]');
      assert.deepEqual(await readProgress(page), { version: 1, collected: [1] });
      // 同一瞬間兩次 click：第二次落在「剛被換掉的舊按鈕」上，也不能再領
      await page.evaluate((k) => { localStorage.removeItem(k); }, STORAGE_KEY);
      await page.reload();
      await page.waitForSelector('[data-screen="preflight"]');
      await page.evaluate(async () => {
        const { registerScreen } = await import('./js/app.js');
        registerScreen('help', { mount(root, ctx) { window.__ctx = ctx; } });
      });
      await page.click('[data-role="help-link"]');
      await page.waitForFunction(() => window.__ctx);
      await page.evaluate(async () => {
        const { registerScreen } = await import('./js/app.js');
        const real = await import('./js/screens/card.js');
        window.__cardMounts = 0;
        registerScreen('card', { mount(root, ctx, params) { window.__cardMounts += 1; return real.mount(root, ctx, params); } });
      });
      await page.evaluate(() => window.__ctx.go('quiz', { stopId: 1, manual: true }));
      await page.waitForSelector('[data-screen="quiz"]');
      const result = await page.evaluate(() => {
        const b = document.querySelector('[data-screen="quiz"] button:has(img[src$="stop-01.jpg"])');
        b.click();
        b.click();
        b.click();
        return window.__ctx.getProgress().collected;
      });
      assert.deepEqual(result, [1]);
      assert.equal(await page.evaluate(() => window.__cardMounts), 1, '只能進一次卡片畫面');
      assert.deepEqual(await readProgress(page), { version: 1, collected: [1] });
      assert.equal(await page.getAttribute('[data-screen]', 'data-screen'), 'card');
      await clickCollect(page);
      // 重新整理後定位器重新開始：剛進尋寶畫面還沒有定位（沒有定位時的目標），等定位進來（出現距離）再看
      await page.waitForSelector('[data-screen="seek"] [data-role="distance"]');
      assert.equal(await stopTitle(page), titleOf(expectTarget([1], STOP1, expectFallback([1]).id)));
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '答題走開：自動進入的答題，移到 50 公尺外並停住（之後不再送定位）→ 約 5 秒後回尋寶；返回鍵不會退回這題',
    fn: () => withApp(FILLED, async (app) => {
      const { page, context } = app;
      await installGeoSpy(page);
      await setPosition(context, STOP1.lat, STOP1.lng, 5);
      await enterSeek(app);
      await page.waitForSelector('[data-screen="quiz"]');
      const before = await page.evaluate(() => window.__geo.fixes);
      await placeSouth(context, 50); // 只送這一次定位，之後不再有新的
      await page.waitForFunction((n) => window.__geo.fixes > n, before);
      const sentAt = Date.now();
      assert.equal(await screenOf(page), 'quiz', '第一次在外面還不算走開');
      await page.waitForSelector('[data-screen="seek"]', { timeout: 9000 });
      const waited = Date.now() - sentAt;
      assert.ok(waited >= 4500, `至少要等約 5 秒（實際 ${waited} ms）`);
      assert.equal(await page.evaluate(() => window.__geo.fixes), before + 1, '整段期間沒有再收到定位（靠 5 秒後用最後一次定位再判斷）');
      assert.equal(await readProgress(page), null, '走開不領卡');
      await pressBack(page, 'preflight'); // 答題這一層已被取代：返回鍵直接回到尋寶之前，不會退回答題
    }),
  },
  {
    name: '答題走開：走到 50 公尺外後只再收到一次精度差的定位就停住 → 約 5 秒後仍回尋寶',
    fn: () => withApp(FILLED, async (app) => {
      const { page, context } = app;
      await installGeoSpy(page);
      await setPosition(context, STOP1.lat, STOP1.lng, 5);
      await enterSeek(app);
      await page.waitForSelector('[data-screen="quiz"]');
      const before = await page.evaluate(() => window.__geo.fixes);
      await placeSouth(context, 50); // 一次精度好的、在外面的定位
      await page.waitForFunction((n) => window.__geo.fixes > n, before);
      const sentAt = Date.now();
      await placeSouth(context, 60, 30); // 然後一次精度差的定位，之後不再有新的
      await page.waitForFunction((n) => window.__geo.fixes > n + 1, before);
      assert.equal(await screenOf(page), 'quiz', '還沒到 5 秒，不算走開');
      await page.waitForSelector('[data-screen="seek"]', { timeout: 9000 });
      const waited = Date.now() - sentAt;
      assert.ok(waited >= 4500, `至少要等約 5 秒（實際 ${waited} ms）`);
      assert.equal(await page.evaluate(() => window.__geo.fixes), before + 2, '整段期間沒有再收到定位');
      assert.equal(await readProgress(page), null, '走開不領卡');
    }),
  },
  {
    name: '答題走開：在外面一次又回到 4 公尺內後停住 → 等超過 5 秒仍留在同一個答題畫面',
    fn: () => withApp(FILLED, async (app) => {
      const { page, context } = app;
      await installGeoSpy(page);
      await setPosition(context, STOP1.lat, STOP1.lng, 5);
      await enterSeek(app);
      await page.waitForSelector('[data-screen="quiz"]');
      await page.evaluate(() => { document.querySelector('[data-screen="quiz"] main').dataset.mark = 'same'; });
      for (const meters of [50, 4]) {
        const before = await page.evaluate(() => window.__geo.fixes);
        await placeSouth(context, meters);
        await page.waitForFunction((n) => window.__geo.fixes > n, before);
      }
      await page.waitForTimeout(LEAVE_WAIT_MS); // 之後不再送定位；舊的計時器不可還活著把人踢出去
      assert.equal(await screenOf(page), 'quiz');
      assert.equal(await page.getAttribute('[data-screen="quiz"] main', 'data-mark'), 'same', '答題畫面不可被重畫');
      assert.equal(await readProgress(page), null);
    }),
  },
  {
    name: '答題走開：在 4→8→4 公尺之間抖動 → 留在同一個答題畫面',
    fn: () => withApp(FILLED, async (app) => {
      const { page, context } = app;
      await installGeoSpy(page);
      await setPosition(context, STOP1.lat, STOP1.lng, 5);
      await enterSeek(app);
      await page.waitForSelector('[data-screen="quiz"]');
      await optionFor(page, STOP1_WRONG_A).click(); // 先製造一個「已答錯」的狀態，重畫就會被洗掉
      await page.evaluate(() => { document.querySelector('[data-screen="quiz"] main').dataset.mark = 'same'; });
      const move = async (meters) => {
        const before = await page.evaluate(() => window.__geo.fixes);
        await placeSouth(context, meters);
        await page.waitForFunction((n) => window.__geo.fixes > n, before);
        assert.equal(await page.getAttribute('[data-screen]', 'data-screen'), 'quiz');
      };
      await move(4);
      await move(8);
      await move(4);
      await page.waitForTimeout(LEAVE_WAIT_MS); // 超過 5 秒的計時也不能把人踢出去
      assert.equal(await screenOf(page), 'quiz');
      assert.equal(await page.getAttribute('[data-screen="quiz"] main', 'data-mark'), 'same', '答題畫面不可被重畫');
      assert.equal(await optionFor(page, STOP1_WRONG_A).isDisabled(), true, '已答錯的選項保持鎖住');
      assert.equal(await page.isVisible('[data-role="hint"]'), true);
      assert.equal(await page.locator('[data-screen]').count(), 1);
      assert.equal(await readProgress(page), null);
    }),
  },
  {
    name: '答題走開：手動（直接答題清單）進入的答題，移到 1 公里外 → 留在答題畫面',
    fn: () => withApp(FILLED, async (app) => {
      const { page, context } = app;
      await installGeoSpy(page);
      await placeSouth(context, 300); // 離寶物 300 公尺（接近模式才有「直接答題」按鈕）
      await enterSeek(app);
      await page.waitForSelector('[data-screen="seek"]');
      await manualToQuiz(page, STOP1.id);
      await optionFor(page, STOP1_WRONG_A).click();
      await page.evaluate(() => { document.querySelector('[data-screen="quiz"] main').dataset.mark = 'same'; });
      for (const meters of [1000, 2000]) {
        const before = await page.evaluate(() => window.__geo.fixes);
        await placeSouth(context, meters);
        await page.waitForFunction((n) => window.__geo.fixes > n, before);
      }
      await page.waitForTimeout(LEAVE_WAIT_MS); // 自動進入的答題這時早就回尋寶了；手動的不接收定位
      assert.equal(await screenOf(page), 'quiz');
      assert.equal(await page.getAttribute('[data-screen="quiz"] main', 'data-mark'), 'same', '答題畫面不可被重畫');
      assert.equal(await optionFor(page, STOP1_WRONG_A).isDisabled(), true, '已答錯的選項保持鎖住');
      assert.equal(await page.isVisible('[data-role="manual-note"]'), true);
      assert.equal(await readProgress(page), null);
    }),
  },
  {
    name: '答題：答題中重新整理（離線）→ 回出發前檢查；已有 1 張卡時按鈕「繼續」→ 按下去回尋寶畫面（同一個目前定點尋寶 2），進度不變',
    fn: () => withApp(FILLED, async (app) => {
      const { page, context } = app;
      await page.addInitScript((key) => {
        if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ version: 1, collected: [1] }));
      }, STORAGE_KEY);
      await open(app);
      await waitOfflineReady(page);
      await page.click('[data-role="start-button"]');
      await page.waitForSelector('[data-screen="seek"]');
      await manualToQuiz(page, expectFallback([1]).id);
      const want = expectFallback([1]); // 沒有定位：最後收到的尋寶 1 那一站還沒收的最小編號
      assert.equal(await stopTitle(page), titleOf(want));
      assert.equal(await optionFor(page, want.photo).count(), 1, '畫面確實是這個寶物的題目');
      await context.setOffline(true);
      await page.reload();
      await page.waitForSelector('[data-screen="preflight"]');
      assert.equal((await page.textContent('[data-role="start-button"]')).trim(), '繼續');
      await page.click('[data-role="start-button"]');
      await page.waitForSelector('[data-screen="seek"]');
      assert.equal(await stopTitle(page), titleOf(want));
      assert.deepEqual(await readProgress(page), { version: 1, collected: [1] });
    }),
  },
  {
    name: '答題：還沒領任何卡時在答題畫面重新整理（離線）→ 按鈕「開始」→ 回尋寶畫面尋寶 1，沒有領卡',
    fn: () => withApp(FILLED, async (app) => {
      const { page, context } = app;
      await open(app);
      await waitOfflineReady(page);
      await page.click('[data-role="start-button"]');
      await manualToQuiz(page, STOP1.id);
      await optionFor(page, STOP1_WRONG_A).click();
      await context.setOffline(true);
      await page.reload();
      await page.waitForSelector('[data-screen="preflight"]');
      assert.equal((await page.textContent('[data-role="start-button"]')).trim(), '開始');
      await page.click('[data-role="start-button"]');
      await page.waitForSelector('[data-screen="seek"]');
      assert.equal(await stopTitle(page), titleOf(expectFallback([])));
      assert.equal(await readProgress(page), null);
    }),
  },
  {
    name: '領卡後重新整理（離線）→ 進度仍在，繼續後目標照新規則（站在尋寶 1 上 → 最近的尋寶 7）；卡片畫面上重新整理也不重複領卡',
    fn: () => withApp(FILLED, async (app) => {
      const { page, context } = app;
      await setPosition(context, STOP1.lat, STOP1.lng, 5);
      await open(app);
      await waitOfflineReady(page);
      await page.click('[data-role="start-button"]');
      await page.waitForSelector('[data-screen="quiz"]');
      await optionFor(page, 'stop-01.jpg').click();
      await page.waitForSelector('[data-screen="card"]');
      await context.setOffline(true);
      await page.reload();
      await page.waitForSelector('[data-screen="preflight"]');
      assert.equal((await page.textContent('[data-role="start-button"]')).trim(), '繼續');
      assert.deepEqual(await readProgress(page), { version: 1, collected: [1] });
      await page.click('[data-role="start-button"]');
      // 剛進尋寶畫面可能還沒有定位（沒有定位時的目標），等定位進來（出現距離）再看
      await page.waitForSelector('[data-screen="seek"] [data-role="distance"]');
      assert.equal(await stopTitle(page), titleOf(expectTarget([1], STOP1, expectFallback([1]).id)));
      assert.deepEqual(await readProgress(page), { version: 1, collected: [1] });
    }),
  },
  {
    name: '直接答題路徑：定位一直沒結果 → 按「GPS 卡住了？直接答題」→ 看到「直接答題模式」→ 答對 → 卡片 → 收進背包 → 尋寶畫面尋寶 2（沒有定位：同一站還沒收的最小編號）',
    fn: () => withApp(FILLED, async (app) => {
      const { page } = app;
      const errors = seekHasNoErrors(page);
      await installGeoSpy(page, { silent: true });
      await enterSeek(app);
      await manualToQuiz(page, expectFallback([]).id);
      assert.equal((await page.textContent('[data-role="manual-note"]')).trim(), '直接答題模式');
      await optionFor(page, STOP1_WRONG_B).click();
      assert.equal(await page.isVisible('[data-role="hint"]'), true);
      await optionFor(page, 'stop-01.jpg').click();
      await page.waitForSelector('[data-screen="card"]');
      assert.equal((await page.textContent('[data-role="card-topic"]')).trim(), STOP1.topic);
      await clickCollect(page);
      await page.waitForSelector('[data-screen="seek"]');
      assert.equal(await stopTitle(page), titleOf(expectFallback([1])));
      assert.deepEqual(await readProgress(page), { version: 1, collected: [1] });
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '答題與卡片：過期或亂給的參數不當機、不領卡——答題 stopId 已領過／不存在／缺／型別不對 → 回尋寶畫面；還沒收的寶物不論編號都能開題；卡片 stopId 未領或不存在 → 回尋寶畫面、不揭曉主題',
    fn: () => withApp(FILLED, async (app) => {
      const { page } = app;
      const errors = seekHasNoErrors(page);
      await page.addInitScript((key) => {
        localStorage.setItem(key, JSON.stringify({ version: 1, collected: [1, 2] }));
      }, STORAGE_KEY);
      await open(app);
      await installCtxProbe(page);
      const TOPIC5 = DATA.stops[4].topic;
      for (const [name, params] of [
        ['quiz', { stopId: 1 }], ['quiz', { stopId: 2 }], ['quiz', { stopId: 999 }],
        ['quiz', {}], ['quiz', { stopId: '3' }], ['quiz', { stopId: null }],
        ['card', { stopId: 3 }], ['card', { stopId: 5 }], ['card', { stopId: 999 }], ['card', {}],
        ['card', { stopId: 'x' }], ['card', { stopId: 5, review: true }], ['card', { stopId: 999, review: true }],
      ]) {
        await page.evaluate(([n, p]) => window.__ctx.go(n, p), [name, params]);
        if (params.review) {
          // 回顧模式的無效卡片：回背包（背包只顯示已得的格子，同樣不揭曉未領卡）
          await page.waitForSelector('[data-screen="backpack"]');
        } else {
          await page.waitForSelector('[data-screen="seek"]');
          assert.equal(await stopTitle(page), titleOf(expectFallback([1, 2])), `${name} ${JSON.stringify(params)} 後應在尋寶畫面`);
        }
        assert.ok(!(await page.textContent('body')).includes(TOPIC5), '未領卡的主題不可揭曉');
        assert.deepEqual(await readProgress(page), { version: 1, collected: [1, 2] },
          `${name} ${JSON.stringify(params)} 不可改變進度`);
        // 回到可再次 go 的狀態
        await page.evaluate(() => window.__ctx.go('help'));
      }
      // 自由順序：還沒收的尋寶 4（不是編號最小的 3）也能開題；只是打開題目，不領卡
      await page.evaluate(() => window.__ctx.go('quiz', { stopId: 4 }));
      await page.waitForSelector('[data-screen="quiz"]');
      assert.equal(await stopTitle(page), titleOf(stopById(4)));
      assert.deepEqual(await readProgress(page), { version: 1, collected: [1, 2] });
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '卡片回顧模式（review:true）：已領的卡可看、按鈕「回背包」→ go backpack、不領卡不改進度；非回顧模式的按鈕是「收進背包」',
    fn: () => withApp(FILLED, async (app) => {
      const { page } = app;
      const errors = seekHasNoErrors(page);
      await page.addInitScript((key) => {
        localStorage.setItem(key, JSON.stringify({ version: 1, collected: [1, 2, 3] }));
      }, STORAGE_KEY);
      await open(app);
      await installCtxProbe(page);
      await page.evaluate(async () => {
        const { registerScreen } = await import('./js/app.js');
        registerScreen('backpack', { mount(root) { root.textContent = 'backpack stub'; } });
      });
      await page.evaluate(() => window.__ctx.go('card', { stopId: 2, review: true }));
      await page.waitForSelector('[data-screen="card"]');
      assert.equal((await page.textContent('[data-role="card-topic"]')).trim(), DATA.stops[1].topic);
      assert.equal((await page.textContent('[data-role="collect-button"]')).trim(), '回背包');
      assert.equal(await page.getAttribute('[data-role="card-photo"]', 'src'), 'images/stop-02.jpg');
      await page.click('[data-role="collect-button"]');
      await page.waitForSelector('[data-screen="backpack"]');
      assert.deepEqual(await readProgress(page), { version: 1, collected: [1, 2, 3] });
      await page.evaluate(() => window.__ctx.go('card', { stopId: 3 }));
      await page.waitForSelector('[data-screen="card"]');
      assert.equal((await page.textContent('[data-role="collect-button"]')).trim(), '收進背包');
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '領到第 20 張卡 → 卡片「收進背包」→ 破關畫面「讀終章」去故事畫面，畫面有結尾文字（資料注入）與「20 張寶物卡都收齊了」',
    fn: () => withApp(STORYFILL, async (app) => {
      const { page } = app;
      const errors = seekHasNoErrors(page);
      await seedProgress(page, 19);
      await open(app);
      await installCtxProbe(page);
      await page.evaluate(() => window.__ctx.go('quiz', { stopId: 20, manual: true }));
      await page.waitForSelector('[data-screen="quiz"]');
      assert.match(await stopTitle(page), /尋寶 20$/);
      await optionFor(page, DATA.stops[19].photo).click();
      await page.waitForSelector('[data-screen="card"]');
      assert.equal((await readProgress(page)).collected.length, 20);
      await clickCollect(page);
      await finaleToStory(page);
      const text = await page.textContent('[data-screen="story"]');
      assert.ok(text.includes(ENDING), '結尾文字要出現在畫面上');
      assert.ok(text.includes('20 張寶物卡都收齊了'));
      assert.equal((await readProgress(page)).collected.length, 20);
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '領到第 20 張卡但 story 畫面不存在 → 卡片與破關畫面的按鈕不當機、留在可操作的畫面（回尋寶畫面）',
    fn: () => withApp(STORYFILL, async (app) => {
      const { page } = app;
      const errors = seekHasNoErrors(page);
      await seedProgress(page, 19);
      await open(app);
      await installCtxProbe(page);
      await page.evaluate(async () => {
        const { registerScreen } = await import('./js/app.js');
        registerScreen('story', null);
        window.__ctx.go('quiz', { stopId: 20, manual: true });
      });
      await optionFor(page, DATA.stops[19].photo).click();
      await page.waitForSelector('[data-screen="card"]');
      await clickCollect(page);
      await page.waitForSelector('[data-role="finale"]');
      await page.click('[data-role="finale-dial"]');
      await page.click('[data-role="finale-story-button"]');
      await page.waitForSelector('[data-screen="seek"]');
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '卡片防連點：答對後 500 ms 內按「收進背包」被忽略（卡片仍在、可看到主題）；500 ms 後才有效；回顧模式的「回背包」沒有這個延遲',
    fn: () => withApp(FILLED, async (app) => {
      const { page } = app;
      const errors = seekHasNoErrors(page);
      await open(app);
      await installCtxProbe(page);
      await page.evaluate(() => window.__ctx.go('quiz', { stopId: 1, manual: true }));
      await page.waitForSelector('[data-screen="quiz"]');
      // 連點：第一下答對進卡片，第二下落在剛換上來的「收進背包」按鈕上（同一支手指、不到 100 ms）
      const second = await page.evaluate(async (photo) => {
        document.querySelector(`[data-screen="quiz"] button:has(img[src$="${photo}"])`).click();
        await new Promise((r) => setTimeout(r, 80));
        const btn = document.querySelector('[data-role="collect-button"]');
        btn.click();
        return document.querySelector('[data-screen]').dataset.screen;
      }, STOP1.photo);
      assert.equal(second, 'card', '第二下點擊後仍是卡片畫面');
      assert.equal(await page.getAttribute('[data-screen]', 'data-screen'), 'card');
      assert.equal((await page.textContent('[data-role="card-topic"]')).trim(), STOP1.topic);
      assert.deepEqual(await readProgress(page), { version: 1, collected: [1] });
      await page.waitForTimeout(CARD_GUARD_MS);
      await page.click('[data-role="collect-button"]');
      await page.waitForSelector('[data-screen="seek"]');
      assert.equal(await stopTitle(page), titleOf(expectFallback([1])));
      // 回顧模式：一掛上就能按
      await page.evaluate(() => window.__ctx.go('card', { stopId: 1, review: true }));
      const left = await page.evaluate(() => {
        document.querySelector('[data-role="collect-button"]').click();
        return document.querySelector('[data-screen]').dataset.screen;
      });
      assert.equal(left, 'backpack');
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '卡片回顧模式：背包畫面不可用（go 回 false）時「回背包」改回尋寶畫面，不卡死',
    fn: () => withApp(FILLED, async (app) => {
      const { page } = app;
      const errors = seekHasNoErrors(page);
      await seedProgress(page, 3);
      await open(app);
      await installCtxProbe(page);
      await page.evaluate(async () => {
        const { registerScreen } = await import('./js/app.js');
        registerScreen('backpack', null);
        window.__ctx.go('card', { stopId: 2, review: true });
      });
      await page.waitForSelector('[data-screen="card"]');
      await page.click('[data-role="collect-button"]');
      await page.waitForSelector('[data-screen="seek"]');
      assert.equal(await stopTitle(page), titleOf(expectFallback([1, 2, 3])));
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '空白內容（題目、提示、卡片說明、故事都是空字串，以 dataTransform 清空）：答題與卡片不丟錯，題目有中性預設字、答錯有預設提示、卡片沒有空的區塊',
    fn: () => withApp(BLANK, async (app) => {
      const { page } = app;
      const errors = seekHasNoErrors(page);
      await installGeoSpy(page, { silent: true });
      await enterSeek(app);
      await manualToQuiz(page, expectFallback([]).id);
      assert.equal((await page.textContent('[data-role="question"]')).trim(), '請選出符合的那一張');
      assert.equal(await page.locator('[data-role="hint"]:visible').count(), 0);
      await optionFor(page, STOP1_WRONG_A).click();
      assert.equal(await page.isVisible('[data-role="hint"]'), true);
      assert.equal((await page.textContent('[data-role="hint"]')).trim(), '再想想，看看現場的岩石與地形');
      await optionFor(page, 'stop-01.jpg').click();
      await page.waitForSelector('[data-screen="card"]');
      assert.equal((await page.textContent('[data-role="card-topic"]')).trim(), STOP1.topic);
      assert.equal(await page.locator('[data-role="card-text"]').count(), 0);
      assert.equal(await page.locator('[data-role="story-fragment"]').count(), 0);
      const empties = await page.locator('[data-screen="card"] p, [data-screen="card"] h2, [data-screen="card"] section')
        .evaluateAll((ns) => ns.filter((n) => n.textContent.trim() === '').length);
      assert.equal(empties, 0, '卡片上不可有空的區塊');
      await clickCollect(page);
      await page.waitForSelector('[data-screen="seek"]');
      assert.equal(await stopTitle(page), titleOf(expectFallback([1])));
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '答題與卡片：資料內容含 HTML 與帶路徑的檔名時，一律當純文字、圖片只取本站相對檔名（不執行、不載入外站）',
    fn: () => withApp({
      dataTransform: (d) => {
        fillContent(d);
        d.stops[0].question = '<img src=x onerror="window.__xss=1">題目';
        d.stops[0].hint = '<b id="evil">提示</b>';
        d.stops[0].cardText = '<script>window.__xss=2</script>說明';
        d.stops[0].storyFragment = '<i>故事</i>';
        d.stops[0].distractors = ['stop-13.jpg', 'https://evil.example/x.jpg'];
        return d;
      },
    }, async (app) => {
      const { page } = app;
      const errors = seekHasNoErrors(page);
      const requests = [];
      page.on('request', (r) => requests.push(r.url()));
      await installGeoSpy(page, { silent: true });
      await enterSeek(app);
      await manualToQuiz(page, expectFallback([]).id);
      assert.equal(await page.locator('#evil').count(), 0);
      assert.ok((await page.textContent('[data-role="question"]')).includes('<img src=x'));
      assert.equal(await page.locator('[data-screen="quiz"] [data-role="option"]').count(), 3);
      assert.ok(requests.every((u) => !u.includes('evil.example')), '不可對外站發出請求');
      await optionFor(page, 'stop-13.jpg').click();
      assert.equal(await page.locator('#evil').count(), 0);
      assert.ok((await page.textContent('[data-role="hint"]')).includes('<b id="evil">'));
      await optionFor(page, 'stop-01.jpg').click();
      await page.waitForSelector('[data-screen="card"]');
      assert.ok((await page.textContent('[data-role="card-text"]')).includes('<script>'));
      assert.equal(await page.evaluate(() => window.__xss), undefined);
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '背包：領 1 張卡後，從尋寶畫面（車上模式）「打開背包」→ 1 格已得（縮圖＋主題）、19 格「？」；未得的格子沒有照片也不透露主題',
    fn: () => withApp(STORYFILL, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      await seedProgress(page, 1);
      await placeSouth(context, 2000);
      await enterSeek(app);
      await page.click('[data-role="backpack-button"]');
      await page.waitForSelector('[data-screen="backpack"]');
      assert.equal(await slots(page).count(), 20);
      assert.equal(await page.locator('[data-screen="backpack"] [data-role="slot"][data-state="collected"]').count(), 1);
      assert.equal(await page.locator('[data-screen="backpack"] [data-role="slot"][data-state="empty"]').count(), 19);
      const first = slots(page).nth(0);
      assert.equal(await first.getAttribute('data-state'), 'collected');
      assert.equal(await first.locator('img').getAttribute('src'), 'images/stop-01.jpg');
      assert.ok((await first.textContent()).includes(STOP1.topic));
      const unknown = slots(page).nth(1);
      assert.equal((await unknown.textContent()).replace(/\s+/g, '').includes('？'), true);
      assert.equal(await page.locator('[data-screen="backpack"] [data-role="slot"] img').count(), 1, '只有已得的一格有縮圖（分組標題的地點徽章不算）');
      const html = await htmlWithoutSiteNames(page, 'backpack');
      for (let i = 1; i < 20; i += 1) {
        assert.ok(!html.includes(DATA.stops[i].topic), `未得的第 ${i + 1} 格不可透露主題`);
        assert.ok(!html.includes(DATA.stops[i].photo), `未得的第 ${i + 1} 格不可透露照片檔名`);
      }
      assert.equal(await emptyBlocks(page, 'backpack'), 0);
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '背包：點已得的格子 → 開啟該卡片（回顧模式、顯示主題、不改進度）→「回背包」回到背包',
    fn: () => withApp(STORYFILL, async (app) => {
      const { page } = app;
      const errors = seekHasNoErrors(page);
      await seedProgress(page, 3);
      await open(app);
      await installCtxProbe(page);
      await page.evaluate(() => window.__ctx.go('backpack'));
      await page.waitForSelector('[data-screen="backpack"]');
      await slots(page).nth(1).click();
      await page.waitForSelector('[data-screen="card"]');
      assert.equal((await page.textContent('[data-role="card-topic"]')).trim(), DATA.stops[1].topic);
      assert.equal((await page.textContent('[data-role="collect-button"]')).trim(), '回背包');
      await page.click('[data-role="collect-button"]');
      await page.waitForSelector('[data-screen="backpack"]');
      assert.equal(await page.locator('[data-role="slot"][data-state="collected"]').count(), 3);
      assert.deepEqual(await readProgress(page), { version: 1, collected: [1, 2, 3] });
      // 未得的格子點了沒有反應（不是按鈕、不開卡片）
      await slots(page).nth(5).click({ force: true });
      await page.waitForTimeout(150);
      assert.equal(await page.getAttribute('[data-screen]', 'data-screen'), 'backpack');
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '背包：「重新開始」按一次不會重置（改成「再按一次確認」）、3 秒後恢復；3 秒內連按兩次才清空進度並回到尋寶 1；離開背包不留計時器',
    fn: () => withApp(STORYFILL, async (app) => {
      const { page } = app;
      const errors = seekHasNoErrors(page);
      await seedProgress(page, 3);
      await open(app);
      await installCtxProbe(page);
      await page.evaluate(() => window.__ctx.go('backpack'));
      await page.waitForSelector('[data-screen="backpack"]');
      const reset = page.locator('[data-role="reset-button"]');
      assert.equal((await reset.textContent()).trim(), '重新開始');
      const original = { version: 1, collected: [1, 2, 3] };
      await reset.click();
      assert.equal((await reset.textContent()).trim(), '再按一次確認');
      assert.deepEqual(await readProgress(page), original, '只按一次不可重置');
      // 頁面計時器是 3000 ms：等到標籤真的換回來為止（上限 6 秒），不賭固定等 3.3 秒
      await page.waitForFunction(() =>
        document.querySelector('[data-role="reset-button"]')?.textContent.trim() === '重新開始', null, { timeout: 6000 });
      assert.equal((await reset.textContent()).trim(), '重新開始', '3 秒後恢復');
      assert.deepEqual(await readProgress(page), original);
      // 超過 3 秒才按第二次 = 重新算第一次
      await reset.click();
      assert.equal((await reset.textContent()).trim(), '再按一次確認');
      assert.deepEqual(await readProgress(page), original);
      // 3 秒內第二次：真的重置
      await reset.click();
      await page.waitForSelector('[data-screen="seek"]');
      assert.equal(await readProgress(page), null, '儲存的進度要清掉');
      assert.deepEqual(await page.evaluate(() => window.__ctx.getProgress()), { version: 1, collected: [] }, '記憶體裡的進度也要重置');
      assert.equal(await stopTitle(page), titleOf(expectFallback([])));
      // 按一次後離開背包：計時器不能在別的畫面作怪
      await page.evaluate(() => window.__ctx.go('backpack'));
      await page.waitForSelector('[data-screen="backpack"]');
      assert.equal(await page.locator('[data-role="slot"][data-state="collected"]').count(), 0);
      // 記錄 3000 ms 的計時器與被取消的計時器，證明離開背包時清理真的執行了
      await page.evaluate(() => {
        window.__t = { set: [], cleared: [] };
        const st = window.setTimeout.bind(window);
        const ct = window.clearTimeout.bind(window);
        window.setTimeout = (fn, ms, ...rest) => {
          const id = st(fn, ms, ...rest);
          if (ms === 3000) window.__t.set.push(id);
          return id;
        };
        window.clearTimeout = (id) => { window.__t.cleared.push(id); return ct(id); };
      });
      await page.click('[data-role="reset-button"]');
      await page.click('[data-role="back-button"]');
      await page.waitForSelector('[data-screen="seek"]');
      const timers = await page.evaluate(() => window.__t);
      assert.equal(timers.set.length, 1, '按一次「重新開始」只會開一個 3 秒計時器');
      assert.ok(timers.cleared.includes(timers.set[0]), '離開背包時，沒用完的 3 秒計時器必須被取消');
      assert.equal(await page.getAttribute('[data-screen]', 'data-screen'), 'seek');
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '集滿流程：以「直接答題」連續領完 20 張 → 第 20 張後經破關畫面進結尾故事（含結尾文字）→ 「回背包」看到 20 格全已得；進度存在 localStorage',
    fn: () => withApp(STORYFILL, async (app) => {
      const { page } = app;
      const errors = seekHasNoErrors(page);
      await installGeoSpy(page, { silent: true });
      await enterSeek(app, { quizStub: false });
      const got = [];
      for (let i = 1; i <= 20; i += 1) {
        const want = expectFallback(got); // 沒有定位時的目標
        await manualToQuiz(page, want.id);
        assert.equal(await stopTitle(page), titleOf(want));
        await optionFor(page, want.photo).click();
        await page.waitForSelector('[data-screen="card"]');
        assert.equal((await page.textContent('[data-role="card-topic"]')).trim(), want.topic);
        got.push(want.id);
        await clickCollect(page);
        if (i < 20) await page.waitForSelector('[data-screen="seek"]');
      }
      await finaleToStory(page);
      assert.equal(new Set(got).size, 20, '20 個寶物各收一次');
      assert.deepEqual((await readProgress(page)).collected, got);
      const text = await page.textContent('[data-screen="story"]');
      assert.ok(text.includes(ENDING));
      assert.ok(text.includes(OPENING));
      assert.ok(text.includes('20 張寶物卡都收齊了'));
      await page.click('[data-role="backpack-button"]');
      await page.waitForSelector('[data-screen="backpack"]');
      assert.equal(await page.locator('[data-role="slot"][data-state="collected"]').count(), 20);
      assert.equal(await page.locator('[data-role="slot"][data-state="empty"]').count(), 0);
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '集滿後離線重新整理 → 出發前檢查按鈕「繼續」→ 尋寶畫面直接導向故事結尾；進度仍是 20 張',
    fn: () => withApp(STORYFILL, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      await open(app);
      await waitOfflineReady(page);
      await installCtxProbe(page);
      await page.evaluate(() => { for (let i = 1; i <= 20; i += 1) window.__ctx.collect(i); });
      assert.equal((await readProgress(page)).collected.length, 20);
      await context.setOffline(true);
      await page.reload();
      await page.waitForSelector('[data-screen="preflight"]');
      assert.equal((await page.textContent('[data-role="start-button"]')).trim(), '繼續');
      await page.click('[data-role="start-button"]');
      await page.waitForSelector('[data-screen="story"]');
      assert.ok((await page.textContent('[data-screen="story"]')).includes(ENDING));
      assert.equal((await readProgress(page)).collected.length, 20);
      await page.click('[data-role="backpack-button"]');
      await page.waitForSelector('[data-screen="backpack"]');
      assert.equal(await page.locator('[data-role="slot"][data-state="collected"]').count(), 20);
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '故事：從尋寶畫面（車上模式）「讀故事」→ 看到開場；返回回到尋寶畫面；有章節與已領卡的片段，沒有領到的片段不出現',
    fn: () => withApp(STORYFILL, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      await seedProgress(page, 2);
      await placeSouth(context, 2000);
      await enterSeek(app);
      await page.click('[data-role="story-button"]');
      await page.waitForSelector('[data-screen="story"]');
      const text = await page.textContent('[data-screen="story"]');
      assert.ok(text.includes(OPENING));
      assert.ok(text.includes(chapterOf('beiguan')));
      assert.ok(text.includes('故事片段1') && text.includes('故事片段2'));
      assert.ok(!text.includes('故事片段3'));
      assert.ok(!text.includes(ENDING), '還沒集滿不可出現結尾');
      assert.ok(!text.includes('20 張寶物卡都收齊了'));
      assert.equal(await emptyBlocks(page, 'story'), 0);
      await page.click('[data-role="back-button"]');
      await page.waitForSelector('[data-screen="seek"]');
      // 車上（800 公尺內沒有寶物）：目標是路線下一站（界標）裡離目前位置最近的
      assert.equal(await stopTitle(page), titleOf(expectTarget([1, 2], southOf(STOP1, 2000))));
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '故事：領滿北關海潮公園 8 張後出現北關的收齊句、只領 7 張時沒有；界標章節要等目標在界標或收過界標的寶物才出現（依站分段）',
    fn: () => withApp(STORYFILL, async (app) => {
      const { page } = app;
      const errors = seekHasNoErrors(page);
      const beiguanDone = DATA.sites[0].completeText;
      assert.ok(beiguanDone, '真實資料北關有收齊句');
      await seedProgress(page, 7);
      await open(app);
      await installCtxProbe(page);
      await page.evaluate(() => window.__ctx.go('story'));
      await page.waitForSelector('[data-screen="story"]');
      let text = await page.textContent('[data-screen="story"]');
      assert.ok(text.includes(chapterOf('beiguan')));
      assert.ok(!text.includes(beiguanDone), '北關還沒收齊，不可出現收齊句');
      assert.ok(!text.includes(chapterOf('jiebiao')));
      await page.evaluate(() => window.__ctx.collect(8));
      await page.evaluate(() => window.__ctx.go('story'));
      await page.waitForSelector('[data-screen="story"]');
      text = await page.textContent('[data-screen="story"]');
      assert.ok(text.includes(beiguanDone), '北關收齊後出現收齊句');
      assert.ok(text.includes('故事片段8'));
      assert.ok(text.indexOf('故事片段8') < text.indexOf(beiguanDone), '收齊句在該站最後一個片段之後');
      assert.ok(!text.includes(chapterOf('jiebiao')), '沒有目標、沒收過界標寶物：還沒有界標章節');
      // 目標落在界標（尋寶畫面挑了界標的寶物）：章節出現在北關之後
      await page.evaluate(() => { window.__ctx.setTargetId(9); window.__ctx.go('story'); });
      await page.waitForSelector('[data-screen="story"]');
      text = await page.textContent('[data-screen="story"]');
      assert.ok(text.includes(chapterOf('jiebiao')), '目標所在的站要有章節');
      assert.ok(text.indexOf(chapterOf('jiebiao')) > text.indexOf(beiguanDone));
      assert.ok(!text.includes('故事片段9'));
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '故事：從背包進入，返回回到背包（from: backpack）',
    fn: () => withApp(STORYFILL, async (app) => {
      const { page } = app;
      const errors = seekHasNoErrors(page);
      await seedProgress(page, 2);
      await open(app);
      await installCtxProbe(page);
      await page.evaluate(() => window.__ctx.go('backpack'));
      await page.waitForSelector('[data-screen="backpack"]');
      await page.click('[data-role="story-button"]');
      await page.waitForSelector('[data-screen="story"]');
      await page.click('[data-role="back-button"]');
      await page.waitForSelector('[data-screen="backpack"]');
      await page.click('[data-role="back-button"]');
      await page.waitForSelector('[data-screen="seek"]');
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '空白內容（故事文字全是空字串，以 dataTransform 清空）：背包與故事畫面不丟錯、沒有空的區塊；故事畫面顯示中性的「故事還沒有內容」',
    fn: () => withApp(BLANK, async (app) => {
      const { page } = app;
      const errors = seekHasNoErrors(page);
      await seedProgress(page, 3);
      await open(app);
      await installCtxProbe(page);
      await page.evaluate(() => window.__ctx.go('backpack'));
      await page.waitForSelector('[data-screen="backpack"]');
      assert.equal(await slots(page).count(), 20);
      assert.equal(await emptyBlocks(page, 'backpack'), 0);
      await page.click('[data-role="story-button"]');
      await page.waitForSelector('[data-screen="story"]');
      assert.ok((await page.textContent('[data-screen="story"]')).includes('故事還沒有內容'));
      assert.equal(await emptyBlocks(page, 'story'), 0);
      // 集滿 + 全部空白：不當機、不出現空區塊，仍有集滿提示
      await page.evaluate(() => { for (let i = 4; i <= 20; i += 1) window.__ctx.collect(i); });
      await page.evaluate(() => window.__ctx.go('story'));
      await page.waitForSelector('[data-screen="story"]');
      assert.ok((await page.textContent('[data-screen="story"]')).includes('20 張寶物卡都收齊了'));
      assert.equal(await emptyBlocks(page, 'story'), 0);
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '背包與故事：資料內容含 HTML 時一律當純文字（主題、章節、片段都不執行）',
    fn: () => withApp({
      dataTransform: (d) => {
        fillStory(d);
        d.stops[0].topic = '<b id="evil-topic">主題</b>';
        d.stops[0].storyFragment = '<i id="evil-frag">片段</i>';
        d.story.opening = '<img src=x onerror="window.__xss=1">';
        return d;
      },
    }, async (app) => {
      const { page } = app;
      const errors = seekHasNoErrors(page);
      await seedProgress(page, 1);
      await open(app);
      await installCtxProbe(page);
      await page.evaluate(() => window.__ctx.go('backpack'));
      await page.waitForSelector('[data-screen="backpack"]');
      assert.equal(await page.locator('#evil-topic').count(), 0);
      assert.ok((await page.textContent('[data-screen="backpack"]')).includes('<b id="evil-topic">'));
      await page.click('[data-role="story-button"]');
      await page.waitForSelector('[data-screen="story"]');
      assert.equal(await page.locator('#evil-frag').count(), 0);
      assert.equal(await page.locator('[data-screen="story"] img').count(), 0);
      assert.equal(await page.evaluate(() => window.__xss), undefined);
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '故事畫面（從尋寶畫面進入、未集滿）返回鍵文字為「繼續尋寶」，按下回到尋寶畫面',
    fn: () => withApp(STORYFILL, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      await seedProgress(page, 2);
      await placeSouth(context, 2000);
      await enterSeek(app);
      await page.click('[data-role="story-button"]');
      await page.waitForSelector('[data-screen="story"]');
      assert.equal(await page.textContent('[data-role="back-button"]'), '繼續尋寶');
      await page.click('[data-role="back-button"]');
      await page.waitForSelector('[data-screen="seek"]');
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '背包畫面（未集滿）返回鍵文字為「繼續尋寶」',
    fn: () => withApp(STORYFILL, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      await seedProgress(page, 1);
      await placeSouth(context, 2000);
      await enterSeek(app);
      await page.click('[data-role="backpack-button"]');
      await page.waitForSelector('[data-screen="backpack"]');
      assert.equal(await page.locator('[data-screen="backpack"] [data-role="slot"][data-state="collected"]').count(), 1);
      assert.equal(await page.textContent('[data-role="back-button"]'), '繼續尋寶');
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: 'HUD：尋寶畫面與答題畫面頂端有已收集數與岩層色帶',
    fn: () => withApp(FILLED, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      const p = northOf(DATA.stops[2], 300);
      const want = expectTarget([1, 2], p);
      const checkHud = async () => {
        assert.equal(await stopTitle(page), titleOf(want));
        assert.equal((await page.textContent('[data-role="hud-count"]')).trim(), '2 / 20');
        assert.equal(await page.locator('[data-role="strata"] .cell').count(), 20);
        assert.equal(await page.locator('[data-role="strata"] .cell.on').count(), 2);
        assert.equal(await page.locator('[data-role="strata"] .strata-seg').count(), 5);
        assert.equal(await page.getAttribute('[data-role="strata"]', 'aria-label'), '已收集 2 / 20');
        assert.equal(await page.getAttribute('[data-role="strata"]', 'role'), 'img');
        assert.equal(await page.locator('[data-role="strata"] .strata-seg').first().getAttribute('data-site-id'), 'beiguan');
      };
      await seedProgress(page, 2);
      await setPosition(context, p.lat, p.lng);
      await enterSeek(app);
      await page.waitForSelector('[data-screen="seek"] [data-role="hud-count"]');
      await checkHud();
      await manualToQuiz(page, want.id);
      await checkHud();
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: 'HUD：全部集滿（stop 為 null）不丟錯、20 格全亮；圖示是裝飾用的內嵌 SVG',
    fn: () => withApp({}, async (app) => {
      const { page } = app;
      const errors = seekHasNoErrors(page);
      await open(app);
      const r = await page.evaluate(async () => {
        const { buildHud } = await import('./js/ui/hud.js');
        const { icon } = await import('./js/ui/icons.js');
        const data = await (await fetch('data/stops.json')).json();
        const done = { version: 1, collected: Array.from({ length: 20 }, (_, i) => i + 1) };
        const hud = buildHud(data, done, null);
        document.body.append(hud);
        const names = ['pin', 'bag', 'book', 'aim', 'lock', 'check', 'x', 'bulb', 'back'];
        return {
          title: hud.querySelector('[data-role="stop-title"]').textContent,
          on: hud.querySelectorAll('.cell.on').length,
          count: hud.querySelector('[data-role="hud-count"]').textContent,
          icons: names.map((n) => {
            const el = icon(n);
            return [el.tagName.toLowerCase(), el.getAttribute('aria-hidden'), el.getAttribute('fill'), el.getAttribute('stroke'), el.childNodes.length > 0];
          }),
          unknown: icon('nope').childNodes.length,
        };
      });
      assert.equal(r.title, '');
      assert.equal(r.on, 20);
      assert.equal(r.count.trim(), '20 / 20');
      for (const row of r.icons) assert.deepEqual(row, ['svg', 'true', 'none', 'currentColor', true]);
      assert.equal(r.unknown, 0);
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '答題畫面新元素：自動到達有「到了！抬頭看看四周」橫幅，按「直接答題」進入則沒有；有「任務」小標與 A／B／C 標籤',
    fn: () => withApp(FILLED, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      await setPosition(context, STOP1.lat, STOP1.lng, 5);
      await enterSeek(app);
      await page.waitForSelector('[data-screen="quiz"]');
      assert.equal((await page.textContent('[data-screen="quiz"] .arrive-banner')).trim(), '到了！抬頭看看四周');
      assert.equal((await page.textContent('[data-screen="quiz"] .quest-label')).trim(), '任務');
      assert.deepEqual(
        await page.locator('[data-role="option"] .opt-tab').evaluateAll((a) => a.map((n) => n.textContent)),
        ['A', 'B', 'C']);
      assert.equal(await page.locator('[data-screen="quiz"] button:not([data-role="back-button"])').count(), 3, '標籤不是按鈕，答題畫面除了返回鈕仍只有三顆按鈕');
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '答題畫面（從「直接答題」進入）沒有到達橫幅；答錯後選項有 .wrong 與 disabled、提示文字嚴格等於資料的 hint；答對仍領卡',
    fn: () => withApp(FILLED, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      await placeSouth(context, 300);
      await enterSeek(app);
      await manualToQuiz(page, expectTarget([], southOf(STOP1, 300)).id);
      assert.equal(await page.locator('.arrive-banner').count(), 0);
      assert.equal((await page.textContent('[data-role="manual-note"]')).trim(), '直接答題模式');
      assert.equal(await page.locator('.hint-wrap').isVisible(), false, '還沒答錯，提示區整塊隱藏');
      const wrong = optionFor(page, STOP1_WRONG_A);
      await wrong.click();
      assert.equal(await wrong.isDisabled(), true);
      assert.equal(await wrong.evaluate((b) => b.classList.contains('wrong')), true);
      assert.equal(await page.locator('.hint-wrap').isVisible(), true);
      assert.equal(await page.textContent('[data-role="hint"]'), STOP1_HINT);
      assert.equal(await wrong.locator('.opt-x svg').count(), 1, '答錯的選項疊有叉叉圖示');
      assert.equal(await wrong.locator('.opt-x').isVisible(), true);
      assert.equal(await optionFor(page, 'stop-01.jpg').locator('.opt-x').isVisible(), false);
      await optionFor(page, 'stop-01.jpg').click();
      await page.waitForSelector('[data-screen="card"]');
      assert.deepEqual(await readProgress(page), { version: 1, collected: [1] });
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '寶物卡：答對後有「獲得寶物！」與「已收 1 / 20」、岩層裝飾（aria-hidden）；從背包回顧時沒有「獲得寶物！」，主題仍在',
    fn: () => withApp(FILLED, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      await setPosition(context, STOP1.lat, STOP1.lng, 5);
      await enterSeek(app);
      await page.waitForSelector('[data-screen="quiz"]');
      await optionFor(page, 'stop-01.jpg').click();
      await page.waitForSelector('[data-screen="card"]');
      assert.equal((await page.textContent('[data-screen="card"] .reveal-title')).trim(), '獲得寶物！');
      assert.equal((await page.textContent('[data-screen="card"] .card-count')).trim(), '已收 1 / 20');
      assert.equal(await page.getAttribute('[data-screen="card"] .card-layers', 'aria-hidden'), 'true');
      assert.equal(await page.locator('[data-screen="card"] .card-layers .cell').count(), 20);
      assert.equal(await page.locator('[data-screen="card"] .card-layers .cell.on').count(), 1);
      assert.equal(await page.locator('[data-screen="card"] .card-frame').count(), 1);
      assert.equal((await page.textContent('[data-role="card-title"]')).trim(), '北關海潮公園　尋寶 1');
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '寶物卡回顧模式（從背包點開）沒有「獲得寶物！」，仍有主題與「已收 1 / 20」',
    fn: () => withApp(FILLED, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      await seedProgress(page, 1);
      await placeSouth(context, 2000);
      await enterSeek(app);
      await page.click('[data-role="backpack-button"]');
      await page.waitForSelector('[data-screen="backpack"]');
      await page.click('[data-role="slot"][data-state="collected"]');
      await page.waitForSelector('[data-screen="card"]');
      assert.equal(await page.locator('.reveal-title').count(), 0);
      assert.equal((await page.textContent('[data-role="card-topic"]')).trim(), STOP1.topic);
      assert.equal((await page.textContent('.card-count')).trim(), '已收 1 / 20');
      assert.equal((await page.textContent('[data-role="collect-button"]')).trim(), '回背包');
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '寶物卡：收齊北關最後一個（亂序收，最後收 2）時出現北關的收齊句；北關還沒收齊時不出現',
    fn: async () => {
      const beiguanDone = DATA.sites[0].completeText;
      assert.ok(beiguanDone, '真實資料北關有收齊句');
      /** 以指定的（亂序）進度開頁，直接答題收尋寶 2，停在寶物卡上。 */
      const answer2With = (seed, check) => withApp(FILLED, async (app) => {
        const { page } = app;
        const errors = seekHasNoErrors(page);
        await page.addInitScript(([key, list]) => {
          localStorage.setItem(key, JSON.stringify({ version: 1, collected: list }));
        }, [STORAGE_KEY, seed]);
        await open(app);
        await installCtxProbe(page);
        await page.evaluate(() => window.__ctx.go('quiz', { stopId: 2, manual: true }));
        await page.waitForSelector('[data-screen="quiz"]');
        await optionFor(page, DATA.stops[1].photo).click();
        await page.waitForSelector('[data-screen="card"]');
        assert.deepEqual((await readProgress(page)).collected, [...seed, 2]);
        await check(page);
        assert.deepEqual(errors, []);
      });
      // 北關還缺 8：收了 2 仍沒收齊 → 不出現；之後補收 8，回顧同一張卡時才出現
      await answer2With([6, 4, 7, 5, 3, 1], async (page) => {
        assert.equal((await page.textContent('[data-screen="card"] .card-count')).trim(), '已收 7 / 20');
        assert.equal(await page.locator('[data-role="complete-text"]').count(), 0, '北關還沒收齊');
        await page.evaluate(() => { window.__ctx.collect(8); window.__ctx.go('card', { stopId: 2, review: true }); });
        await page.waitForSelector('[data-screen="card"] [data-role="complete-text"]');
        assert.equal((await page.textContent('[data-role="complete-text"]')).trim(), beiguanDone, '回顧模式也顯示');
        assert.equal((await page.textContent('[data-screen="card"] .card-count')).trim(), '已收 8 / 20');
      });
      // 亂序收齊、最後收 2：剛收齊的這張出現，且在故事片段下方；另一站的卡不出現北關的收齊句
      await answer2With([8, 6, 4, 7, 5, 3, 1], async (page) => {
        assert.equal(await page.locator('[data-role="complete-text"]').count(), 1);
        assert.equal((await page.textContent('[data-role="complete-text"]')).trim(), beiguanDone);
        assert.ok(await page.evaluate(() => {
          const f = document.querySelector('[data-role="story-fragment"]');
          const c = document.querySelector('[data-role="complete-text"]');
          return Boolean(f.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING);
        }), '收齊句在故事片段下方');
        await page.evaluate(() => { window.__ctx.collect(9); window.__ctx.go('card', { stopId: 9, review: true }); });
        await page.waitForSelector('[data-screen="card"]');
        assert.equal(await page.locator('[data-role="complete-text"]').count(), 0, '界標還沒收齊，界標的卡沒有收齊句');
      });
    },
  },
  {
    name: '寶物卡動畫：剛獲得時進場只跑一次（600 ms 後沒有仍在跑的動畫）；從背包回顧時沒有動畫；偏好減少動態時完全沒有動畫',
    fn: async () => {
      const probe = (reduced, review) => withApp(FILLED, async (app) => {
        const { page } = app;
        await page.emulateMedia({ reducedMotion: reduced ? 'reduce' : 'no-preference' });
        await seedProgress(page, 1);
        await open(app);
        await installCtxProbe(page);
        await page.evaluate((r) => window.__ctx.go('card', r ? { stopId: 1, review: true } : { stopId: 1 }), review);
        await page.waitForSelector('[data-screen="card"]');
        const early = await page.evaluate(() => document.getAnimations().map((a) => a.animationName ?? a.transitionProperty));
        await page.waitForTimeout(800);
        const late = await page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').length);
        return { early, late };
      });
      const obtained = await probe(false, false);
      assert.ok(obtained.early.includes('card-in'), `剛獲得時應有進場動畫，實際：${JSON.stringify(obtained.early)}`);
      assert.equal(obtained.late, 0, '進場動畫跑完後不再有動畫');
      const review = await probe(false, true);
      assert.deepEqual(review.early, [], '從背包回顧不是「獲得」的時刻，不播動畫');
      const reduced = await probe(true, false);
      assert.deepEqual(reduced.early, [], '偏好減少動態時不可有任何動畫');
    },
  },
  {
    name: '背包分組：領 6 張 → 五個地點分組、北關 6 / 8、界標 0 / 4；格子仍是 20 個、6 個已得；未得的格子沒有照片也不透露主題',
    fn: () => withApp({ ...STORYFILL, viewport: { width: 390, height: 844 } }, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      await seedProgress(page, 6);
      await placeSouth(context, 2000);
      await enterSeek(app);
      await page.click('[data-role="backpack-button"]');
      await page.waitForSelector('[data-screen="backpack"]');
      assert.equal(await page.locator('.slot-group').count(), 5);
      assert.deepEqual(await page.locator('.slot-group').evaluateAll((a) => a.map((g) => g.getAttribute('data-site-id'))),
        DATA.sites.map((s) => s.id));
      assert.deepEqual(await page.locator('.slot-group h3').evaluateAll((a) => a.map((h) => h.textContent)),
        DATA.sites.map((s) => s.name), '標題是資料裡的完整地點名稱');
      assert.equal((await page.locator('.slot-group .group-count').nth(0).textContent()).trim(), '6 / 8');
      assert.equal((await page.locator('.slot-group .group-count').nth(1).textContent()).trim(), '0 / 4');
      assert.equal((await page.textContent('[data-role="count"]')).trim(), '已收集 6 / 20');
      assert.equal(await page.locator('[data-role="slots"] [data-role="slot"]').count(), 20);
      assert.equal(await page.locator('[data-role="slot"][data-state="collected"]').count(), 6);
      assert.equal(await page.locator('[data-role="slot"][data-state="empty"] img').count(), 0);
      assert.equal(await page.locator('[data-role="slot"][data-state="empty"] svg').count(), 14, '未得的格子顯示鎖頭');
      const html = await htmlWithoutSiteNames(page, 'backpack');
      for (let i = 6; i < 20; i += 1) assert.ok(!html.includes(DATA.stops[i].topic), `未得的第 ${i + 1} 格不可透露主題`);
      // 底部操作列：捲到頁面頂端時仍在視窗內
      await page.evaluate(() => window.scrollTo(0, 0));
      const box = await page.locator('.pack-bar').boundingBox();
      assert.ok(box.y + box.height <= 844 + 0.5, `操作列應固定在視窗底部：${JSON.stringify(box)}`);
      assert.ok(box.y >= 844 - 300, '操作列在畫面下方');
      assert.equal((await page.textContent('.pack-bar [data-role="back-button"]')).trim(), '繼續尋寶');
      assert.equal((await page.textContent('.pack-bar [data-role="story-button"]')).trim(), '讀故事');
      // 點已得的格子仍進回顧模式
      await page.click('[data-role="slot"][data-state="collected"]');
      await page.waitForSelector('[data-screen="card"]');
      assert.equal(await page.locator('.reveal-title').count(), 0);
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '背包分組：集滿 20 張 → 每組全滿、沒有「繼續尋寶」、只留「讀故事」',
    fn: () => withApp(STORYFILL, async (app) => {
      const { page } = app;
      const errors = seekHasNoErrors(page);
      await seedProgress(page, 20);
      await open(app);
      await installCtxProbe(page);
      await page.evaluate(() => window.__ctx.go('backpack'));
      await page.waitForSelector('[data-screen="backpack"]');
      assert.deepEqual(await page.locator('.slot-group .group-count').evaluateAll((a) => a.map((n) => n.textContent.trim())),
        ['8 / 8', '4 / 4', '3 / 3', '2 / 2', '3 / 3']);
      assert.equal(await page.locator('[data-role="back-button"]').count(), 0);
      assert.equal(await page.locator('.pack-bar [data-role="story-button"]').count(), 1);
      assert.equal(await page.locator('[data-role="reset-button"]').count(), 1);
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: 'LINE 內建瀏覽器（390×844）：警告完整在第一屏、是 main 最前面的區塊之一、標題 >= 24px，且在主視覺預留位之前；開始鈕離第一屏不超過一個螢幕高',
    fn: () => withApp({ userAgent: LINE_UA, viewport: { width: 390, height: 844 } }, async (app) => {
      const { page } = app;
      await open(app);
      const box = await page.locator('[data-role="in-app-warning"]').boundingBox();
      assert.ok(box.y + box.height <= 844, `警告應完整在第一屏內：${JSON.stringify(box)}`);
      const titleSize = await page.locator('.warning-title').evaluate((n) => parseFloat(getComputedStyle(n).fontSize));
      assert.ok(titleSize >= 24, `警告標題字級 ${titleSize}px`);
      const info = await page.evaluate(() => {
        const main = document.querySelector('main');
        const kids = [...main.children];
        const warnIdx = kids.findIndex((n) => n.matches('[data-role="in-app-warning"]'));
        const heroIdx = kids.findIndex((n) => n.matches('.hero-slot'));
        return { warnIdx, heroIdx };
      });
      assert.ok(info.warnIdx >= 0 && info.warnIdx <= 1, `警告在 main 的第 ${info.warnIdx} 個子元素`);
      assert.ok(info.heroIdx > info.warnIdx, '主視覺預留位在警告之後，不會把警告擠下去');
      const start = await page.locator('[data-role="start-button"]').boundingBox();
      assert.ok(start.y <= 844 * 2, `開始鈕離頂端 ${start.y}px`);
    }),
  },
  {
    name: '離線時顯示字型仍載入：在線載入並等離線資料存好，斷網重新整理後 Geo Display 為 loaded',
    fn: () => withApp({}, async (app) => {
      const { page, context } = app;
      await open(app);
      await waitOfflineReady(page);
      await context.setOffline(true);
      await page.reload();
      await page.waitForSelector('[data-screen="preflight"]');
      const loaded = await page.evaluate(() =>
        document.fonts.ready.then(() => [...document.fonts].some((f) => f.family.includes('Geo Display') && f.status === 'loaded')));
      assert.equal(loaded, true, '離線時顯示字型要從快取載入');
    }),
  },
  {
    name: '羅盤盤面：approach 且有朝向 → 盤面不暗、有北東南西與箭頭、膠囊「往箭頭方向走」、距離 textContent 仍是舊格式；數字與單位分開放',
    fn: () => withApp({}, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      await placeSouth(context, 300);
      await enterSeek(app);
      await page.waitForSelector('[data-role="distance"]');
      // 瀏覽器自己可能補送一個 alpha 為 null 的事件：先等它過去，再送我們的朝向
      await page.evaluate(() => {
        window.__oriSeen = 0;
        window.addEventListener('deviceorientationabsolute', () => { window.__oriSeen += 1; });
      });
      await page.click('[data-role="compass-button"]');
      await page.waitForSelector('[data-role="compass-button"]', { state: 'detached' });
      await page.waitForFunction(() => window.__oriSeen > 0, null, { timeout: 1500 }).catch(() => {});
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await page.evaluate(() =>
        window.dispatchEvent(new DeviceOrientationEvent('deviceorientationabsolute', { alpha: 90, absolute: true })));
      await page.waitForFunction(() => document.querySelector('[data-role="arrow"] .needle *'));
      assert.equal(await page.locator('[data-role="arrow"].dim').count(), 0);
      assert.equal(await page.getAttribute('[data-role="arrow"]', 'aria-label'), '目標方向');
      assert.equal(await page.locator('[data-role="arrow"] text').count(), 4, '北東南西');
      assert.equal((await page.textContent('[data-role="approach-chip"]')).trim(), '往箭頭方向走');
      assert.equal(await page.locator('[data-role="compass-hint"]').isVisible(), false);
      assert.equal(await distanceText(page), '距離目標約 300 公尺');
      assert.equal(await page.textContent('[data-role="distance"] .dist-num'), '300');
      assert.equal(await page.textContent('[data-role="distance"] .dist-unit'), '公尺');
      assert.match(await ringStyle(page), /rotate\(90deg\)/, '朝向 270 度 → 外圈轉 90 度，北才指向真正的北');
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '羅盤盤面：沒有朝向資料 → 盤面變暗、沒有 text 與箭頭、沒有膠囊、顯示「邊走邊看距離變小還是變大」；near 時仍有「很近了」',
    fn: () => withApp({}, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      await placeSouth(context, 300);
      await enterSeek(app);
      await page.waitForSelector('[data-role="distance"]');
      await expectDialNoDirection(page);
      assert.equal(await page.locator('[data-role="approach-chip"]').isVisible(), false);
      assert.equal(await page.locator('[data-role="compass-hint"]').isVisible(), true);
      await placeSouth(context, 8);
      await page.waitForSelector('[data-role="near-hint"]');
      await expectDialNoDirection(page);
      assert.equal((await page.textContent('[data-role="near-hint"]')).trim(), '很近了，抬頭看看四周');
      assert.equal(await distanceText(page), '距離目標約 8 公尺');
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '羅盤盤面：朝向從 359 變 1 度 → 外圈與箭頭都走最短路徑（變化小於 10 度），不倒轉整圈',
    fn: () => withApp({}, async (app) => {
      const { page, context } = app;
      await placeSouth(context, 300);
      await enterSeek(app);
      await page.waitForSelector('[data-role="distance"]');
      await page.evaluate(() => {
        window.__oriSeen = 0;
        window.addEventListener('deviceorientationabsolute', () => { window.__oriSeen += 1; });
      });
      await page.click('[data-role="compass-button"]');
      await page.waitForSelector('[data-role="compass-button"]', { state: 'detached' });
      await page.waitForFunction(() => window.__oriSeen > 0, null, { timeout: 1500 }).catch(() => {});
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const send = (alpha) => page.evaluate((a) =>
        window.dispatchEvent(new DeviceOrientationEvent('deviceorientationabsolute', { alpha: a, absolute: true })), alpha);
      const deg = (style) => parseFloat(/rotate\((-?[\d.]+)deg\)/.exec(style)[1]);
      await send(1); // 朝向 359
      const ring1Style = await ringStyle(page);
      const ring1 = deg(ring1Style);
      const needle1 = deg(await needleStyle(page));
      await page.waitForTimeout(150);
      await send(359); // 朝向 1
      await page.waitForFunction((before) => document.querySelector('[data-role="arrow"] .ring')?.getAttribute('style') !== before, ring1Style);
      const ring2 = deg(await ringStyle(page));
      const needle2 = deg(await needleStyle(page));
      assert.ok(Math.abs(ring2 - ring1) < 10, `外圈 ${ring1} → ${ring2}`);
      assert.ok(Math.abs(needle2 - needle1) < 10, `箭頭 ${needle1} → ${needle2}`);
    }),
  },
  {
    name: '車上路線圖：進度 0、位置在遠處 → 5 個節點（第一個 next、其餘 todo、沒有 done）、圓點在起點、距離文字格式不變',
    fn: () => withApp({}, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      await placeSouth(context, 3000);
      await enterSeek(app);
      await page.waitForSelector('[data-role="distance"]');
      assert.equal(await page.locator('.route-node').count(), 5);
      assert.deepEqual(await page.locator('.route-node').evaluateAll((a) => a.map((n) => n.getAttribute('data-state'))),
        ['next', 'todo', 'todo', 'todo', 'todo']);
      assert.deepEqual(await page.locator('.route-node').evaluateAll((a) => a.map((n) => n.getAttribute('data-site-id'))),
        DATA.sites.map((s) => s.id));
      for (const [i, site] of DATA.sites.entries()) {
        assert.equal(await page.locator('.route-node text').nth(i).textContent(), site.name, '節點旁是完整地點名稱');
      }
      assert.equal(await page.locator('svg[role="img"] .route-dot').count(), 1);
      const dot = await page.locator('.route-dot').evaluate((c) => [Number(c.getAttribute('cx')), Number(c.getAttribute('cy'))]);
      const start = (await page.getAttribute('svg.route', 'data-start')).split(',').map(Number);
      assert.deepEqual(dot, start, '沒領過卡：圓點放在起點');
      assert.match(await page.getAttribute('svg.route', 'aria-label'), /^路線：.*下一站北關海潮公園/);
      assert.match(await distanceText(page), /^下一站：北關海潮公園　還有約 [\d.]+ 公里$/);
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '車上路線圖：領完北關 8 張、位置在北關與界標之間 → 北關 done、界標 next、圓點在兩節點之間',
    fn: () => withApp({}, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      await seedProgress(page, 8);
      const a = DATA.stops[7];
      const b = DATA.stops[8];
      // 往前走了約一半：下一站（尋寶 9）必須在車上模式（> 800 公尺）才會看到路線圖
      const mid = { lat: (a.lat + b.lat) / 2, lng: (a.lng + b.lng) / 2 };
      await setPosition(context, mid.lat, mid.lng, 5);
      await enterSeek(app);
      await page.waitForSelector('[data-role="distance"]');
      assert.deepEqual(await page.locator('.route-node').evaluateAll((n) => n.map((x) => x.getAttribute('data-state'))),
        ['done', 'next', 'todo', 'todo', 'todo']);
      assert.equal(await page.locator('.route-node[data-state="done"] svg').count(), 1, '已完成的節點有打勾圖示');
      const pos = await page.evaluate(() => {
        const nodes = [...document.querySelectorAll('.route-node')].map((n) => [Number(n.dataset.x), Number(n.dataset.y)]);
        const dot = document.querySelector('.route-dot');
        return { n0: nodes[0], n1: nodes[1], dot: [Number(dot.getAttribute('cx')), Number(dot.getAttribute('cy'))] };
      });
      const between = (v, p, q) => v >= Math.min(p, q) - 1e-6 && v <= Math.max(p, q) + 1e-6;
      assert.ok(between(pos.dot[0], pos.n0[0], pos.n1[0]) && between(pos.dot[1], pos.n0[1], pos.n1[1]),
        `圓點 ${pos.dot} 應在 ${pos.n0} 與 ${pos.n1} 之間`);
      assert.notDeepEqual(pos.dot, pos.n0, '走了一半，圓點離開上一個節點');
      assert.notDeepEqual(pos.dot, pos.n1, '還沒到，圓點還沒到下一個節點');
      assert.match(await distanceText(page), /^下一站：界標潛點　還有約 /);
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '車上路線圖：北關只收 3 張就上車（800 公尺內沒有寶物）→ 下一站界標是 next、北關沒收齊是 todo（不是 done）、不報錯；三個按鈕仍在',
    fn: () => withApp({}, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      await seedProgress(page, 3);
      const p = northOf(DATA.stops[3], 3000);
      const want = expectTarget([1, 2, 3], p);
      assert.equal(want.siteId, 'jiebiao', '最遠到過北關，路線下一站是界標');
      await setPosition(context, p.lat, p.lng, 5);
      await enterSeek(app);
      await page.waitForSelector('[data-role="distance"]');
      assert.deepEqual(await page.locator('.route-node').evaluateAll((n) => n.map((x) => x.getAttribute('data-state'))),
        DATA.sites.map((site) => (site.id === want.siteId ? 'next' : 'todo')));
      assert.equal(await stopTitle(page), titleOf(want));
      assert.match(await distanceText(page), /^下一站：界標潛點　還有約 /);
      for (const role of ['story-button', 'backpack-button', 'maps-link']) {
        assert.equal(await page.locator(`[data-role="${role}"]`).count(), 1);
      }
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '美術：出發前檢查有首頁主視覺（已載入、裝飾用 alt 為空、在警告之後）；背包每組標題有地點徽章；離線重新整理後仍載入',
    fn: () => withApp({ viewport: { width: 390, height: 844 } }, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      await open(app);
      await waitOfflineReady(page);
      const hero = page.locator('.hero-slot .hero-art');
      assert.equal(await hero.count(), 1);
      assert.equal(await hero.getAttribute('alt'), '');
      assert.equal(await hero.getAttribute('src'), 'images/art/hero-compass.jpg');
      await page.waitForFunction(() => { const i = document.querySelector('.hero-art'); return i && i.complete && i.naturalWidth > 0; });
      await context.setOffline(true);
      await page.reload();
      await page.waitForSelector('.hero-slot .hero-art');
      await page.waitForFunction(() => { const i = document.querySelector('.hero-art'); return i && i.complete && i.naturalWidth > 0; });
      await installCtxProbe(page);
      await page.evaluate(() => window.__ctx.go('backpack'));
      await page.waitForSelector('[data-screen="backpack"]');
      const badges = await page.locator('.slot-group .group-head img.badge').evaluateAll((a) => a.map((i) => [i.getAttribute('src'), i.getAttribute('alt'), i.naturalWidth > 0]));
      assert.deepEqual(badges.map((b) => b[0]), DATA.sites.map((s) => `images/art/site-${s.id}.jpg`));
      for (const b of badges) { assert.equal(b[1], ''); assert.equal(b[2], true, '徽章離線也載入'); }
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '美術備援：未知地點的徽章換成帶編號的色塊、沒有序號時回 null；主視覺有圖時用 <img>，不報錯',
    fn: () => withApp({}, async (app) => {
      const { page } = app;
      const errors = seekHasNoErrors(page);
      await open(app);
      const r = await page.evaluate(async () => {
        const mod = await import('./js/ui/art.js');
        // ART 是凍結的常數，這裡只能驗證備援分支裡「未知地點」的行為；ART 內設為 null 的備援靠程式碼審查
        const unknown = mod.siteBadge('no-such-site', 4);
        const none = mod.siteBadge('no-such-site');
        return {
          unknownTag: unknown && unknown.className, unknownText: unknown && unknown.textContent, none,
          hero: mod.heroCompass().querySelector('img, svg').tagName.toLowerCase(),
        };
      });
      assert.equal(r.unknownTag, 'badge-chip');
      assert.equal(r.unknownText, '4');
      assert.equal(r.none, null);
      assert.equal(r.hero, 'img');
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '版面檢查：360×740、390×844、430×932 的各畫面各狀態沒有橫向捲動、按鈕與選項高度 >= 48 px',
    fn: async () => {
      const problems = [];
      for (const [w, h] of LAYOUT_SIZES) problems.push(...(await layoutRun({ viewport: { width: w, height: h } }, `${w}x${h}`)));
      assert.deepEqual(problems, []);
    },
  },
  {
    name: '版面檢查：地點名 30 個字、主題名 40 個字（老師之後改資料）時，360 px 寬各畫面仍沒有橫向捲動、觸控區 >= 48 px',
    fn: async () => {
      const longNames = (d) => {
        d.sites.forEach((site, i) => { site.name = `第${i + 1}個地點的名稱特別特別長而且還要繼續寫下去直到三十個字為止`.slice(0, 30); });
        d.stops.forEach((st, i) => { st.topic = `第${i + 1}個定點的主題名稱非常非常長，長到四十個字都寫不完還要繼續寫下去才行啊啊啊`.slice(0, 40); });
        return d;
      };
      const problems = await layoutRun({ viewport: { width: 360, height: 740 }, dataTransform: longNames }, 'long-360');
      assert.deepEqual(problems, []);
    },
  },
  {
    name: '車上路線圖：地點名 30 個字時折行，各地點標籤互不重疊、都在畫面內（360 px 寬）',
    fn: () => withApp({
      viewport: { width: 360, height: 740 },
      dataTransform: (d) => {
        d.sites.forEach((site, i) => { site.name = `第${i + 1}個地點的名稱特別特別長而且還要繼續寫下去直到三十個字為止`.slice(0, 30); });
        return d;
      },
    }, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      await placeSouth(context, 3000);
      await enterSeek(app);
      await page.waitForSelector('.route-node');
      const boxes = await page.locator('.route-name').evaluateAll((a) => a.map((n) => { const r = n.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; }));
      assert.equal(boxes.length, 5);
      for (const [l, , r] of boxes) assert.ok(l >= 0 && r <= 360, `標籤超出畫面：${l}–${r}`);
      for (let i = 0; i < boxes.length; i += 1) {
        for (let j = i + 1; j < boxes.length; j += 1) {
          const a = boxes[i]; const b = boxes[j];
          const overlap = a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
          assert.equal(overlap, false, `標籤 ${i + 1} 與 ${j + 1} 重疊`);
        }
      }
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '尋寶畫面不把「直接答題」與定位不準警告推到第一屏之外：360×740、390×844，走近／靠近，有無定位不準，有無開羅盤',
    fn: async () => {
      const problems = [];
      for (const [w, h] of [[360, 740], [390, 844]]) {
        for (const meters of [300, 8]) {
          for (const accuracy of [5, 100]) {
            for (const compass of [false, true]) {
              const tag = `${w}x${h} ${meters}m 精度${accuracy} 羅盤${compass ? '開' : '關'}`;
              await withApp({ viewport: { width: w, height: h } }, async (app) => {
                const { page, context } = app;
                await placeSouth(context, meters, accuracy);
                await enterSeek(app);
                await page.waitForSelector('[data-role="distance"]');
                if (compass) {
                  await page.evaluate(() => { window.__oriSeen = 0; window.addEventListener('deviceorientationabsolute', () => { window.__oriSeen += 1; }); });
                  await page.click('[data-role="compass-button"]');
                  await page.waitForFunction(() => window.__oriSeen > 0, null, { timeout: 1500 }).catch(() => {});
                  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
                  await page.evaluate(() => window.dispatchEvent(new DeviceOrientationEvent('deviceorientationabsolute', { alpha: 90, absolute: true })));
                  await page.waitForFunction(() => document.querySelector('[data-role="arrow"] .needle *'));
                }
                await page.waitForTimeout(200);
                const manual = await page.locator('[data-role="manual-button"]').boundingBox();
                if (manual.y + manual.height > h) problems.push(`${tag}: 「直接答題」在第一屏外（底 ${Math.round(manual.y + manual.height)} > ${h}）`);
                if (accuracy === 100) {
                  const poor = await page.locator('[data-role="poor-accuracy"]');
                  if (!(await poor.isVisible())) { problems.push(`${tag}: 定位不準警告沒顯示`); return; }
                  const pb = await poor.boundingBox();
                  if (pb.y + pb.height > h) problems.push(`${tag}: 定位不準警告在第一屏外（底 ${Math.round(pb.y + pb.height)} > ${h}）`);
                  if (pb.y > manual.y) problems.push(`${tag}: 警告應在「直接答題」之上`);
                }
              });
            }
          }
        }
      }
      assert.deepEqual(problems, []);
    },
  },
  {
    name: '羅盤盤面：朝向第一次出現（或失效後回來）時指針直接到位、不從 0 度掃過去；北東南西畫在指針之上；暗掉時不當成圖片朗讀',
    fn: () => withApp({}, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      await placeSouth(context, 300);
      await enterSeek(app);
      await page.waitForSelector('[data-role="distance"]');
      assert.equal(await page.getAttribute('[data-role="arrow"]', 'aria-hidden'), 'true', '沒有方向資料時盤面只是裝飾，不朗讀');
      await page.evaluate(() => {
        window.__oriSeen = 0;
        window.addEventListener('deviceorientationabsolute', () => { window.__oriSeen += 1; });
      });
      await page.click('[data-role="compass-button"]');
      await page.waitForSelector('[data-role="compass-button"]', { state: 'detached' });
      await page.waitForFunction(() => window.__oriSeen > 0, null, { timeout: 1500 }).catch(() => {});
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const sweeps = () => page.evaluate(() =>
        document.getAnimations().filter((a) => a.transitionProperty === 'transform').length);
      const send = (alpha) => page.evaluate((a) => {
        window.dispatchEvent(new DeviceOrientationEvent('deviceorientationabsolute', { alpha: a, absolute: true }));
        void document.body.offsetWidth; // 讓樣式立刻計算，過渡動畫才會被建立
        return document.getAnimations().filter((x) => x.transitionProperty === 'transform').length;
      }, alpha);
      assert.equal(await send(90), 0, '第一次出現朝向：直接到位，沒有過渡動畫');
      assert.equal(await page.getAttribute('[data-role="arrow"]', 'aria-hidden'), null);
      assert.equal(await page.getAttribute('[data-role="arrow"]', 'aria-label'), '目標方向');
      // 北東南西在指針之上（DOM 順序在指針之後）
      assert.equal(await page.evaluate(() => {
        const kids = [...document.querySelectorAll('[data-role="arrow"] svg > g')].map((g) => g.getAttribute('class'));
        return kids.indexOf('labels') > kids.indexOf('needle') && kids.indexOf('needle') >= 0;
      }), true);
      await page.waitForTimeout(350); // 等「直接到位」的保護解除
      assert.ok((await send(60)) >= 2, '之後的朝向變化仍有 0.2 秒過渡（外圈、指針、北東南西）');
      // 朝向失效後回來：同樣直接到位
      await page.waitForTimeout(350);
      await page.evaluate(() => window.dispatchEvent(new DeviceOrientationEvent('deviceorientationabsolute', { alpha: null, absolute: true })));
      await page.waitForFunction(() => document.querySelector('[data-role="arrow"].dim'));
      assert.equal(await page.getAttribute('[data-role="arrow"]', 'aria-hidden'), 'true');
      await page.waitForTimeout(350);
      assert.equal(await send(120), 0, '朝向回來：直接到位，不從舊角度掃過去');
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '按鈕顏色與字型：「收進背包」是熔岩色主要鈕、車上模式「讀故事」是黃銅色；「獲得寶物！」與到達橫幅用顯示字型；A／B／C 標籤不隱藏；空格子是有標籤的圖',
    fn: () => withApp(FILLED, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      const bg = (sel) => page.locator(sel).evaluate((n) => getComputedStyle(n).backgroundColor);
      const font = (sel) => page.locator(sel).evaluate((n) => getComputedStyle(n).fontFamily);
      await setPosition(context, STOP1.lat, STOP1.lng, 5);
      await enterSeek(app);
      await page.waitForSelector('[data-screen="quiz"]');
      assert.ok((await font('.arrive-banner')).includes('Geo Display'));
      assert.equal(await page.locator('.opt-tab[aria-hidden]').count(), 0, 'A／B／C 標籤給讀屏軟體讀');
      await optionFor(page, 'stop-01.jpg').click();
      await page.waitForSelector('[data-screen="card"]');
      assert.ok((await font('.reveal-title')).includes('Geo Display'));
      assert.equal(await bg('[data-role="collect-button"]'), 'rgb(232, 96, 58)', '「收進背包」是熔岩色主要行動');
      await clickCollect(page);
      await page.waitForSelector('[data-screen="seek"], [data-screen="quiz"]');
      // 車上模式
      const p = northOf(DATA.stops[1], 3000);
      await setPosition(context, p.lat, p.lng, 5);
      await page.waitForSelector('[data-role="story-button"]');
      assert.equal(await bg('[data-role="story-button"]'), 'rgb(227, 169, 47)', '車上模式「讀故事」是黃銅色（前進類）');
      assert.notEqual(await bg('[data-role="backpack-button"]'), 'rgb(227, 169, 47)');
      // 背包空格子
      await page.click('[data-role="backpack-button"]');
      await page.waitForSelector('[data-screen="backpack"]');
      const empty = page.locator('[data-role="slot"][data-state="empty"]').first();
      assert.equal(await empty.getAttribute('role'), 'img');
      assert.match(await empty.getAttribute('aria-label'), /尚未取得/);
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '車上模式：頂端儀表有「前往下一站」小標、下一站卡片看得到「還有約」；走近／靠近模式沒有小標；距離 textContent 格式不變',
    fn: () => withApp({}, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      await placeSouth(context, 3000);
      await enterSeek(app);
      await page.waitForSelector('[data-role="distance"]');
      assert.equal((await page.textContent('.hud .hud-label')).trim(), '前往下一站');
      assert.equal(await stopTitle(page), titleOf(expectTarget([], southOf(STOP1, 3000))), '標題 textContent 不變');
      assert.equal(await page.locator('.next-card .nc-far').isVisible(), true);
      assert.match((await page.textContent('.next-card .nc-far')).trim(), /^還有約\s*[\d.]+ 公里$/);
      assert.match(await distanceText(page), /^下一站：北關海潮公園　還有約 [\d.]+ 公里$/);
      await placeSouth(context, 300);
      await page.waitForFunction(() => /^距離目標約/.test(document.querySelector('[data-role="distance"]')?.textContent.trim() || ''));
      assert.equal(await page.locator('.hud-label').count(), 0, '走近模式不顯示「前往下一站」');
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '車上路線圖：每個節點旁有地點徽章（圖檔、裝飾用 alt 空、在節點外側），名稱仍在、不超出畫面',
    fn: () => withApp({ viewport: { width: 360, height: 740 } }, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      await placeSouth(context, 3000);
      await enterSeek(app);
      await page.waitForSelector('.route-node');
      const info = await page.locator('.route-node').evaluateAll((a) => a.map((n) => {
        const img = n.querySelector('image');
        const r = img?.getBoundingClientRect();
        return { src: img?.getAttribute('href'), left: r?.left, right: r?.right };
      }));
      assert.deepEqual(info.map((i) => i.src), DATA.sites.map((st) => `images/art/site-${st.id}.jpg`));
      for (const i of info) assert.ok(i.left >= 0 && i.right <= 360, `徽章超出畫面 ${i.left}–${i.right}`);
      assert.equal(await page.locator('.route-node text').count(), 5);
      assert.deepEqual(errors, []);
    }),
  },

  // ================= 返回鍵：走過的畫面依序退回，一路到出發前檢查 =================
  {
    name: '返回鍵：出發前檢查 → 尋寶 → 返回鍵回到出發前檢查',
    fn: () => withApp({}, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      await placeSouth(context, 2000);
      await enterSeek(app, { quizStub: false });
      assert.equal(await screenOf(page), 'seek');
      await pressBack(page, 'preflight');
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '返回鍵：尋寶 → 打開背包 → 「繼續尋寶」→ 返回鍵回到出發前檢查，不是背包',
    fn: () => withApp({}, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      await placeSouth(context, 2000);
      await enterSeek(app, { quizStub: false });
      await page.click('[data-role="backpack-button"]');
      await page.waitForSelector('[data-screen="backpack"]');
      await page.click('[data-screen="backpack"] [data-role="back-button"]');
      await page.waitForSelector('[data-screen="seek"]');
      await pressBack(page, 'preflight');
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '返回鍵：尋寶 → 讀故事 → 「繼續尋寶」→ 返回鍵回到出發前檢查；讀故事時按返回鍵回到尋寶',
    fn: () => withApp(STORYFILL, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      await placeSouth(context, 2000);
      await enterSeek(app, { quizStub: false });
      await page.click('[data-role="story-button"]');
      await page.waitForSelector('[data-screen="story"]');
      await pressBack(page, 'seek');
      await page.click('[data-role="story-button"]');
      await page.waitForSelector('[data-screen="story"]');
      await page.click('[data-role="back-button"]');
      await page.waitForSelector('[data-screen="seek"]');
      await pressBack(page, 'preflight');
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '返回鍵：背包 → 翻看已領的卡 → 「回背包」→ 返回鍵回到尋寶（不是卡片）',
    fn: () => withApp(FILLED, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      await seedProgress(page, 1);
      await placeSouth(context, 2000);
      await enterSeek(app, { quizStub: false });
      await page.click('[data-role="backpack-button"]');
      await page.waitForSelector('[data-screen="backpack"]');
      await page.click('[data-screen="backpack"] [data-role="slot"][data-state="collected"]');
      await page.waitForSelector('[data-screen="card"]');
      await page.click('[data-role="collect-button"]');
      await page.waitForSelector('[data-screen="backpack"]');
      await pressBack(page, 'seek');
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '返回鍵：背包「重新開始」（按兩次確認）→ 回到尋寶，返回鍵再回到出發前檢查',
    fn: () => withApp(FILLED, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      await seedProgress(page, 1);
      await placeSouth(context, 2000);
      await enterSeek(app, { quizStub: false });
      await page.click('[data-role="backpack-button"]');
      await page.waitForSelector('[data-screen="backpack"]');
      await page.click('[data-role="reset-button"]');
      await page.click('[data-role="reset-button"]');
      await page.waitForSelector('[data-screen="seek"]');
      assert.equal(await stopTitle(page), titleOf(expectTarget([], southOf(STOP1, 2000))));
      await pressBack(page, 'preflight');
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '返回鍵：「直接答題」答對 → 寶物卡 → 「收進背包」回尋寶 → 返回鍵回到出發前檢查，不會退回答題或寶物卡',
    fn: () => withApp(FILLED, async (app) => {
      const { page } = app;
      const errors = seekHasNoErrors(page);
      await installGeoSpy(page, { silent: true });
      await enterSeek(app, { quizStub: false });
      await manualToQuiz(page, expectFallback([]).id);
      await optionFor(page, 'stop-01.jpg').click();
      await page.waitForSelector('[data-screen="card"]');
      await clickCollect(page);
      await page.waitForSelector('[data-screen="seek"]');
      assert.equal(await stopTitle(page), titleOf(expectFallback([1])));
      await pressBack(page, 'preflight');
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '返回鍵：20 張都領完 → 開始 → 故事結尾；返回鍵回到出發前檢查，不會在尋寶與故事之間繞圈',
    fn: () => withApp(STORYFILL, async (app) => {
      const { page } = app;
      const errors = seekHasNoErrors(page);
      await seedProgress(page, 20);
      await open(app);
      await page.click('[data-role="start-button"]');
      await page.waitForSelector('[data-screen="story"]');
      await pressBack(page, 'preflight');
      await page.waitForTimeout(500);
      assert.equal(await screenOf(page), 'preflight');
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '返回鍵：重新整理後只剩出發前檢查，再按返回鍵不會掛出錯誤的畫面',
    fn: () => withApp({}, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      await placeSouth(context, 2000);
      await enterSeek(app, { quizStub: false });
      await page.reload();
      await page.waitForSelector('[data-screen]');
      assert.equal(await screenOf(page), 'preflight');
      await page.goBack();
      await page.waitForSelector('[data-screen]');
      assert.equal(await screenOf(page), 'preflight');
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '返回鍵：退回的同一刻畫面又前進（mount 裡接連 go）→ 歷史紀錄仍然正確，返回鍵回到上一層',
    fn: () => withApp({}, async (app) => {
      const { page } = app;
      const errors = seekHasNoErrors(page);
      await open(app);
      await installCtxProbe(page);
      await page.evaluate(async () => {
        const { registerScreen } = await import('./js/app.js');
        registerScreen('hop', { mount(root, ctx) { ctx.go('preflight'); ctx.go('help'); } });
      });
      await page.evaluate(() => window.__ctx.go('help'));
      await page.evaluate(() => window.__ctx.go('hop'));
      await page.waitForTimeout(300);
      assert.equal(await screenOf(page), 'help');
      await pressBack(page, 'preflight');
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '返回鍵：站在尋寶 1 定點上自動進答題 → 返回鍵回尋寶，等 1.5 秒仍停在尋寶（顯示「到了！」與「直接答題」），不會被送回答題',
    fn: () => withApp(FILLED, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      await setPosition(context, STOP1.lat, STOP1.lng, 5);
      await enterSeek(app, { quizStub: false });
      await page.waitForSelector('[data-screen="quiz"]');
      await pressBack(page, 'seek');
      await page.waitForTimeout(1500);
      assert.equal(await screenOf(page), 'seek');
      assert.equal(await page.isVisible('[data-role="manual-button"]'), true);
      assert.ok((await seekText(page)).includes('到了！'));
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '返回鍵：暫停自動答題期間，按「直接答題」仍可答題',
    fn: () => withApp(FILLED, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      await setPosition(context, STOP1.lat, STOP1.lng, 5);
      await enterSeek(app, { quizStub: false });
      await page.waitForSelector('[data-screen="quiz"]');
      await pressBack(page, 'seek');
      await manualToQuiz(page, STOP1.id);
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '返回鍵：走出 5 公尺再走回來，恢復自動進答題',
    fn: () => withApp(FILLED, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      await setPosition(context, STOP1.lat, STOP1.lng, 5);
      await enterSeek(app, { quizStub: false });
      await page.waitForSelector('[data-screen="quiz"]');
      await pressBack(page, 'seek');
      await placeSouth(context, 100);
      await page.waitForSelector('[data-screen="seek"] [data-role="distance"]');
      await page.waitForTimeout(500);
      assert.equal(await screenOf(page), 'seek');
      await setPosition(context, STOP1.lat, STOP1.lng, 5);
      await page.waitForSelector('[data-screen="quiz"]');
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '畫面返回鈕：尋寶畫面在車上、走近、靠近三種模式都有「回上一步」，點了回到出發前檢查',
    fn: () => withApp({}, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      const backText = async () => (await page.textContent('[data-screen="seek"] [data-role="back-button"]')).trim();
      await placeSouth(context, 1000);
      await enterSeek(app, { quizStub: false });
      await page.waitForSelector('[data-screen="seek"] [data-role="story-button"]'); // 車上模式
      assert.equal(await backText(), '回上一步');
      assert.equal(await page.isVisible('[data-screen="seek"] [data-role="back-button"]'), true);
      await placeSouth(context, 100);
      await page.waitForSelector('[data-screen="seek"] [data-role="compass-hint"]'); // 走近模式
      assert.equal(await page.locator('[data-role="near-hint"]').count(), 0);
      assert.equal(await backText(), '回上一步');
      await placeSouth(context, 8);
      await page.waitForSelector('[data-screen="seek"] [data-role="near-hint"]'); // 靠近模式
      assert.equal(await backText(), '回上一步');
      await page.click('[data-screen="seek"] [data-role="back-button"]');
      await page.waitForSelector('[data-screen="preflight"]');
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '畫面返回鈕：答題畫面有「回尋寶」，點了回尋寶畫面，且不會被立刻送回答題',
    fn: () => withApp(FILLED, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      await setPosition(context, STOP1.lat, STOP1.lng, 5);
      await enterSeek(app, { quizStub: false });
      await page.waitForSelector('[data-screen="quiz"]');
      assert.equal((await page.textContent('[data-screen="quiz"] [data-role="back-button"]')).trim(), '回尋寶');
      await page.click('[data-screen="quiz"] [data-role="back-button"]');
      await page.waitForSelector('[data-screen="seek"]');
      await page.waitForTimeout(1500);
      assert.equal(await screenOf(page), 'seek');
      assert.deepEqual(errors, []);
    }),
  },
  // ---- 最終審查後的修正 ----
  {
    name: '返回鍵：真的答完第 20 題 → 寶物卡 → 「收進背包」→ 破關畫面「讀終章」進故事結尾 → 按一次返回鍵就回到出發前檢查（不是留在故事或破關畫面）',
    fn: () => withApp(STORYFILL, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      const last = DATA.stops[19];
      await seedProgress(page, 19);
      await setPosition(context, last.lat, last.lng, 5);
      await enterSeek(app, { quizStub: false });
      await page.waitForSelector('[data-screen="quiz"]');
      await optionFor(page, last.photo).click();
      await page.waitForSelector('[data-screen="card"]');
      await clickCollect(page);
      await finaleToStory(page);
      assert.ok((await page.textContent('[data-screen="story"]')).includes(ENDING));
      await pressBack(page, 'preflight');
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '返回鍵：瀏覽器把答題前一層（尋寶）跳過、直接退到出發前檢查時，仍然停在尋寶畫面，之後返回鍵回到出發前檢查',
    fn: () => withApp(FILLED, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      await setPosition(context, STOP1.lat, STOP1.lng, 5);
      await enterSeek(app, { quizStub: false });
      await page.waitForSelector('[data-screen="quiz"]');
      await page.evaluate(() => history.go(-2)); // 模擬 Android Chrome 跳過沒有使用者操作而新增的歷史紀錄
      await page.waitForSelector('[data-screen="seek"]');
      await page.waitForTimeout(500);
      assert.equal(await screenOf(page), 'seek');
      assert.ok((await seekText(page)).includes('到了！'), '仍暫停自動答題，顯示「到了！」');
      await pressBack(page, 'preflight');
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '畫面返回鈕：同一瞬間連點兩次「回尋寶」只退一層（回到尋寶，不是出發前檢查）',
    fn: () => withApp(FILLED, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      await setPosition(context, STOP1.lat, STOP1.lng, 5);
      await enterSeek(app, { quizStub: false });
      await page.waitForSelector('[data-screen="quiz"]');
      await page.evaluate(() => {
        const b = document.querySelector('[data-screen="quiz"] [data-role="back-button"]');
        b.click();
        b.click();
      });
      await page.waitForSelector('[data-screen="seek"]');
      await page.waitForTimeout(700);
      assert.equal(await screenOf(page), 'seek');
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '返回鍵：退回的畫面一律從最上面開始，不會被瀏覽器還原到上次捲動的位置',
    fn: () => withApp(STORYFILL, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      await seedProgress(page, 1);
      await placeSouth(context, 2000);
      await enterSeek(app, { quizStub: false });
      await page.click('[data-role="backpack-button"]');
      await page.waitForSelector('[data-screen="backpack"]');
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      assert.ok(await page.evaluate(() => window.scrollY) > 0, '背包要夠長才有意義');
      await page.click('[data-screen="backpack"] [data-role="story-button"]');
      await page.waitForSelector('[data-screen="story"]');
      await pressBack(page, 'backpack');
      assert.equal(await page.evaluate(() => window.scrollY), 0);
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '返回鍵：從答題退出後只走到 8 公尺（靠近）再回到定點，仍不自動進答題；要走到 10 公尺外（50 公尺）才恢復',
    fn: () => withApp(FILLED, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      await setPosition(context, STOP1.lat, STOP1.lng, 5);
      await enterSeek(app, { quizStub: false });
      await page.waitForSelector('[data-screen="quiz"]');
      await pressBack(page, 'seek');
      await placeSouth(context, 8); // 離開 5 公尺，但還在 10 公尺內（靠近模式）
      await page.waitForSelector('[data-screen="seek"] [data-role="near-hint"]');
      await setPosition(context, STOP1.lat, STOP1.lng, 5); // GPS 飄回定點上
      await page.waitForTimeout(1500);
      assert.equal(await screenOf(page), 'seek', '靠近模式不算走遠，不能又被送去答題');
      assert.ok((await seekText(page)).includes('到了！'));
      await placeSouth(context, 50); // 走到 10 公尺外（走近模式）
      await page.waitForSelector('[data-screen="seek"] [data-role="compass-hint"]');
      await page.waitForTimeout(300);
      await setPosition(context, STOP1.lat, STOP1.lng, 5);
      await page.waitForSelector('[data-screen="quiz"]');
      assert.deepEqual(errors, []);
    }),
  },

  // ================= 自由順序、跨站補收、「很近了」改 10 公尺 =================
  {
    name: '自由順序：還沒收任何寶物、站在尋寶 7 上 → 進入尋寶 7 的答題（不是 1）',
    fn: () => withApp(FILLED, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      const s7 = stopById(7);
      await setPosition(context, s7.lat, s7.lng, 5);
      await enterSeek(app, { quizStub: false });
      await page.waitForSelector('[data-screen="quiz"]');
      assert.equal(await stopTitle(page), titleOf(s7));
      assert.equal((await page.textContent('[data-role="question"]')).trim(), '題目7：請選出符合的那一張');
      assert.equal(await optionFor(page, s7.photo).count(), 1, '選項裡有尋寶 7 的正確照片');
      assert.equal(await readProgress(page), null, '還沒答，不可領卡');
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '自由順序：收了尋寶 1 之後回到尋寶畫面，目標是離目前位置最近的還沒收的寶物（站在 1 上 → 尋寶 7）',
    fn: () => withApp(FILLED, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      await setPosition(context, STOP1.lat, STOP1.lng, 5);
      await enterSeek(app, { quizStub: false });
      await page.waitForSelector('[data-screen="quiz"]');
      assert.equal(await stopTitle(page), titleOf(STOP1));
      await optionFor(page, STOP1.photo).click();
      await page.waitForSelector('[data-screen="card"]');
      await clickCollect(page);
      await page.waitForSelector('[data-screen="seek"] [data-role="distance"]');
      const want = expectTarget([1], STOP1, 1);
      assert.equal(want.id, 7, '尋寶 7 離尋寶 1 約 12 公尺，是最近的還沒收的寶物');
      assert.equal(await stopTitle(page), titleOf(want));
      assert.equal(await screenOf(page), 'seek', '尋寶 7 不在 5 公尺內，不自動進答題');
      assert.deepEqual(await readProgress(page), { version: 1, collected: [1] });
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '跨站：北關只收 1、2，站在尋寶 9 上 → 進入尋寶 9 的答題；答對後背包北關 2/8、界標 1/4',
    fn: () => withApp(FILLED, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      const s9 = stopById(9);
      await seedProgress(page, 2);
      await setPosition(context, s9.lat, s9.lng, 5);
      await enterSeek(app, { quizStub: false });
      await page.waitForSelector('[data-screen="quiz"]');
      assert.equal(await stopTitle(page), titleOf(s9));
      await optionFor(page, s9.photo).click();
      await page.waitForSelector('[data-screen="card"]');
      await clickCollect(page);
      await page.waitForSelector('[data-screen="seek"]');
      assert.deepEqual(await readProgress(page), { version: 1, collected: [1, 2, 9] });
      // 上車（離每個寶物都超過 800 公尺）才有「打開背包」
      const far = southOf(s9, 3000);
      await setPosition(context, far.lat, far.lng, 5);
      await page.click('[data-role="backpack-button"]');
      await page.waitForSelector('[data-screen="backpack"]');
      const counts = await page.locator('.slot-group .group-count').evaluateAll((a) => a.map((n) => n.textContent.trim()));
      assert.equal(counts[0], '2 / 8', '北關 2 / 8');
      assert.equal(counts[1], '1 / 4', '界標 1 / 4');
      assert.equal(await page.locator('[data-role="slot"][data-state="collected"]').count(), 3);
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '很近了：距目標 8 公尺出現「很近了，抬頭看看四周」，15 公尺不出現',
    fn: () => withApp(FILLED, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      await placeSouth(context, 15);
      await enterSeek(app, { quizStub: false });
      await page.waitForSelector('[data-screen="seek"] [data-role="distance"]');
      assert.equal(await stopTitle(page), titleOf(expectTarget([], southOf(STOP1, 15))));
      assert.equal(await distanceText(page), '距離目標約 15 公尺');
      assert.equal(await page.locator('[data-role="near-hint"]').count(), 0, '15 公尺還不算很近');
      await placeSouth(context, 8);
      await page.waitForSelector('[data-screen="seek"] [data-role="near-hint"]');
      assert.equal((await page.textContent('[data-role="near-hint"]')).trim(), '很近了，抬頭看看四周');
      assert.equal(await distanceText(page), '距離目標約 8 公尺');
      assert.equal(await stopTitle(page), titleOf(STOP1));
      await placeSouth(context, 15);
      await page.waitForSelector('[data-screen="seek"] [data-role="near-hint"]', { state: 'detached' });
      assert.equal(await distanceText(page), '距離目標約 15 公尺');
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '精度 30 公尺的定位飄到隔壁寶物上：目標標題不變、不進答題（尋寶 3、4）',
    fn: () => withApp(FILLED, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      const s3 = stopById(3);
      const s4 = stopById(4);
      const by3 = southOf(s3, 8); // 離尋寶 3 約 8 公尺、離尋寶 4 約 19 公尺
      assert.equal(expectTarget([], by3).id, 3);
      await setPosition(context, by3.lat, by3.lng, 5);
      await enterSeek(app, { quizStub: false });
      await page.waitForSelector('[data-screen="seek"] [data-role="distance"]');
      assert.equal(await stopTitle(page), titleOf(s3));
      const before = await distanceText(page);
      // 精度 30 公尺（差於 25）的定位剛好落在尋寶 4 上：沿用尋寶 3，距離照這次定位算
      await setPosition(context, s4.lat, s4.lng, 30);
      await page.waitForFunction((b) => document.querySelector('[data-role="distance"]')?.textContent.trim() !== b, before);
      assert.equal(await page.isVisible('[data-role="poor-accuracy"]'), true, '這次定位確實被當成精度差');
      await page.waitForTimeout(1500);
      assert.equal(await screenOf(page), 'seek', '不可自動打開尋寶 4 的題目');
      assert.equal(await stopTitle(page), titleOf(s3), '目標維持尋寶 3');
      // 對照：同一個位置精度變好（5 公尺），才換成尋寶 4 並進答題
      await setPosition(context, s4.lat, s4.lng, 5);
      await page.waitForSelector('[data-screen="quiz"]');
      assert.equal(await stopTitle(page), titleOf(s4));
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '精度 40 公尺的定位落在寶物 5 公尺內：不自動進答題，顯示「到了！」與「直接答題」；之後精度 5 公尺的定位才進答題',
    fn: () => withApp(FILLED, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      const far = southOf(STOP1, 50);
      await setPosition(context, far.lat, far.lng, 5);
      await enterSeek(app, { quizStub: false });
      await page.waitForSelector('[data-screen="seek"] [data-role="distance"]');
      // 精度 40 公尺（差於 25）的定位剛好落在尋寶 1 上
      await setPosition(context, STOP1.lat, STOP1.lng, 40);
      await page.waitForFunction(() => document.querySelector('[data-screen="seek"]')?.textContent.includes('到了！'));
      await page.waitForTimeout(1500);
      assert.equal(await screenOf(page), 'seek', '精度差的定位不可自動進答題');
      assert.equal(await page.isVisible('[data-role="manual-button"]'), true, '「直接答題」仍可按');
      // 對照：同一個位置精度變好（5 公尺），才進答題
      await setPosition(context, STOP1.lat, STOP1.lng, 5);
      await page.waitForSelector('[data-screen="quiz"]');
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '目標換了：頂端標題、Google 地圖連結、「直接答題」、車上的「前往下一站」小標都跟著新目標（儀表只有一個）',
    fn: () => withApp(FILLED, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      const by9 = southOf(stopById(9), 8); // 界標的尋寶 9 旁；上車時下一站是北關，上一個目標 9 不在其中
      const far = southOf(STOP1, 3000);
      const by6 = southOf(stopById(6), 7); // 離尋寶 6 約 7 公尺，離 3、4、5 都超過 18 公尺
      const t1 = expectTarget([], by9);
      const t2 = expectTarget([], far, t1.id);
      const t3 = expectTarget([], by6, t2.id);
      assert.deepEqual([t1.id, t2.id, t3.id], [9, 1, 6]);
      const href = () => page.getAttribute('a[data-role="maps-link"]', 'href');
      await setPosition(context, by9.lat, by9.lng, 5);
      await enterSeek(app);
      await page.waitForSelector('[data-screen="seek"] [data-role="distance"]');
      assert.equal(await stopTitle(page), titleOf(t1));
      assert.equal(await href(), mapsUrl(t1));
      // 上車：上一個目標 9 不在下一站（北關）裡，目標換成北關裡最近的 1，換成車上模式的畫面
      await setPosition(context, far.lat, far.lng, 5);
      await page.waitForSelector('[data-screen="seek"] [data-role="story-button"]');
      assert.equal(await stopTitle(page), titleOf(t2));
      assert.equal(await href(), mapsUrl(t2));
      assert.equal((await page.textContent('.hud .hud-label')).trim(), '前往下一站');
      assert.equal(await page.locator('[data-screen="seek"] .hud').count(), 1, '舊儀表要換掉，不能疊兩個');
      // 走到尋寶 6 旁：同樣是靠近模式，但目標換了，地圖連結與「直接答題」要指向尋寶 6
      await setPosition(context, by6.lat, by6.lng, 5);
      await page.waitForSelector('[data-screen="seek"] [data-role="near-hint"]');
      assert.equal(await stopTitle(page), titleOf(t3));
      assert.equal(await href(), mapsUrl(t3));
      assert.equal(await page.locator('.hud-label').count(), 0);
      assert.equal(await page.locator('[data-screen="seek"] .hud').count(), 1);
      await manualToQuiz(page, t3.id);
      assert.deepEqual(await page.evaluate(() => window.__quizCalls), [{ stopId: t3.id, manual: true }]);
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '返回鍵暫停只對那一個寶物：從尋寶 3 的答題退出後，走到尋寶 4 的 5 公尺內（離 3 還不到 10 公尺）→ 照樣自動進尋寶 4 的答題',
    fn: () => withApp(FILLED, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      const s3 = stopById(3);
      const s4 = stopById(4);
      // 尋寶 4 往尋寶 3 走 4 公尺：離 4 約 4 公尺（5 公尺內）、離 3 約 6.6 公尺（還在 10 公尺內，暫停不會解除）
      const t = 4 / 10.65;
      const between = { lat: s4.lat + (s3.lat - s4.lat) * t, lng: s4.lng + (s3.lng - s4.lng) * t };
      assert.equal(expectTarget([], between, 3).id, 4);
      await setPosition(context, s3.lat, s3.lng, 5);
      await enterSeek(app, { quizStub: false });
      await page.waitForSelector('[data-screen="quiz"]');
      assert.equal(await stopTitle(page), titleOf(s3));
      await pressBack(page, 'seek');
      assert.ok((await seekText(page)).includes('到了！'), '尋寶 3 暫停自動答題');
      await setPosition(context, between.lat, between.lng, 5);
      await page.waitForSelector('[data-screen="quiz"]');
      assert.equal(await stopTitle(page), titleOf(s4));
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '返回鍵退出答題後，精度差的定位飄到 10 公尺外不算走開：回到寶物上不會又跳答題',
    fn: () => withApp(FILLED, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      await setPosition(context, STOP1.lat, STOP1.lng, 5);
      await enterSeek(app, { quizStub: false });
      await page.waitForSelector('[data-screen="quiz"]');
      await pressBack(page, 'seek');
      assert.ok((await seekText(page)).includes('到了！'), '尋寶 1 暫停自動答題');
      // 洞穴裡飄掉的定位：精度 30 公尺（差於 25），落在 15 公尺外（超過 10 公尺）
      await placeSouth(context, 15, 30);
      await page.waitForFunction(() => document.querySelector('[data-role="distance"]')?.textContent.trim() === '距離目標約 15 公尺');
      assert.equal(await page.isVisible('[data-role="poor-accuracy"]'), true, '這次定位確實被當成精度差');
      // 下一次好的定位回到寶物上：暫停還在，不可又被送去答題
      await setPosition(context, STOP1.lat, STOP1.lng, 5);
      await page.waitForFunction(() => document.querySelector('[data-screen="quiz"]')
        || document.querySelector('[data-screen="seek"]')?.textContent.includes('到了！'));
      await page.waitForTimeout(1500);
      assert.equal(await screenOf(page), 'seek', '精度差的定位不算走開，不可又跳答題');
      assert.ok((await seekText(page)).includes('到了！'));
      // 對照：精度好的定位走到 10 公尺外（50 公尺）才恢復，回到寶物上照樣自動進答題
      await placeSouth(context, 50);
      await page.waitForFunction(() => document.querySelector('[data-role="distance"]')?.textContent.trim() === '距離目標約 50 公尺');
      await setPosition(context, STOP1.lat, STOP1.lng, 5);
      await page.waitForSelector('[data-screen="quiz"]');
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '直接答題清單：目標在北關、北關收過 1 → 清單先列北關 2–8，再列其他站；不出現任何教師版主題',
    fn: () => withApp({}, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      await seedProgress(page, 1);
      const pos = southOf(stopById(2), 300);
      await setPosition(context, pos.lat, pos.lng, 5);
      await enterSeek(app);
      await page.waitForSelector('[data-screen="seek"] [data-role="distance"]');
      assert.equal(expectTarget([1], pos).siteId, 'beiguan', '前提：目標在北關');
      await page.click('[data-role="manual-button"]');
      await page.waitForSelector('[data-screen="pick"]');
      assert.equal((await page.textContent('[data-screen="pick"] h1')).trim(), '直接答題');
      assert.equal((await page.textContent('[data-role="pick-note"]')).trim(), '選一個要答的寶物');
      assert.equal((await page.textContent('[data-role="back-button"]')).trim(), '回尋寶');
      // 站的順序：北關第一，其餘照 data.sites 順序
      assert.deepEqual(
        await page.locator('.pick-group').evaluateAll((n) => n.map((g) => g.getAttribute('data-site-id'))),
        DATA.sites.map((x) => x.id),
      );
      const names = await page.locator('.pick-group h2').allTextContents();
      assert.deepEqual(names, DATA.sites.map((x) => x.name));
      // 項目：沒收過的寶物，依 data.stops 順序、依站分組；北關沒有 1
      const ids = await page.locator('[data-role="pick-item"]').evaluateAll((n) => n.map((b) => Number(b.getAttribute('data-stop-id'))));
      assert.deepEqual(ids, DATA.stops.filter((x) => x.id !== 1).map((x) => x.id));
      assert.deepEqual(ids.slice(0, 7), [2, 3, 4, 5, 6, 7, 8]);
      const first18 = (q) => { const c = Array.from(q); return c.length > 18 ? `${c.slice(0, 18).join('')}…` : q; };
      for (const x of DATA.stops.filter((y) => y.id !== 1)) {
        const text = (await page.locator(`[data-role="pick-item"][data-stop-id="${x.id}"]`).textContent()).trim();
        assert.equal(text, `${x.studentName}${first18(x.question)}`);
      }
      // 不洩題：每一項的文字只有寶物名與題目開頭（上面已逐字比對），畫面其餘部分與屬性也沒有教師版主題。
      // （題目本身可能剛好含有現象名稱，例如「找出有平移斷層的那張」，所以先拿掉各項的文字再查。）
      const rest = await page.evaluate(() => {
        const clone = document.querySelector('[data-screen="pick"]').cloneNode(true);
        // 站名（上面已逐字比對）也拿掉：有的主題名剛好是站名的一部分（「秘境」在「萊萊秘境」裡）
        clone.querySelectorAll('.pick-name, .pick-question, .pick-group h2').forEach((n) => n.remove());
        return clone.innerHTML;
      });
      for (const x of DATA.stops) assert.ok(!rest.includes(x.topic), `不可出現主題：${x.topic}`);
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '直接答題清單：目標在界標 → 界標排第一，其餘站照路線順序接在後面',
    fn: () => withApp({}, async (app) => {
      const { page, context } = app;
      await seedProgress(page, 1);
      const pos = southOf(stopById(9), 300);
      await setPosition(context, pos.lat, pos.lng, 5);
      await enterSeek(app);
      await page.waitForSelector('[data-screen="seek"] [data-role="distance"]');
      assert.equal(expectTarget([1], pos).siteId, 'jiebiao', '前提：目標在界標');
      await page.click('[data-role="manual-button"]');
      await page.waitForSelector('[data-screen="pick"]');
      assert.deepEqual(
        await page.locator('.pick-group').evaluateAll((n) => n.map((g) => g.getAttribute('data-site-id'))),
        ['jiebiao', 'beiguan', 'laila', 'maoao', 'longdong'],
      );
    }),
  },
  {
    name: '直接答題清單：點尋寶 5 → 尋寶 5 的答題（直接答題模式），答對後回尋寶，進度含 5',
    fn: () => withApp({}, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      const pos = southOf(STOP1, 300);
      await setPosition(context, pos.lat, pos.lng, 5);
      await enterSeek(app);
      await page.waitForSelector('[data-screen="seek"] [data-role="distance"]');
      const five = stopById(5);
      await manualToQuiz(page, five.id);
      assert.equal(await stopTitle(page), titleOf(five));
      assert.equal((await page.textContent('[data-role="manual-note"]')).trim(), '直接答題模式');
      assert.equal(await optionFor(page, five.photo).count(), 1, '畫面確實是尋寶 5 的題目');
      assert.deepEqual(await page.evaluate(() => window.__quizCalls), [{ stopId: 5, manual: true }]);
      await optionFor(page, five.photo).click();
      await page.waitForSelector('[data-screen="card"]');
      await clickCollect(page);
      await page.waitForSelector('[data-screen="seek"]');
      assert.ok((await readProgress(page)).collected.includes(5));
      assert.deepEqual(await readProgress(page), { version: 1, collected: [5] });
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '直接答題清單：按「回尋寶」或返回鍵回到尋寶畫面',
    fn: () => withApp({}, async (app) => {
      const { page, context } = app;
      const errors = seekHasNoErrors(page);
      const pos = southOf(STOP1, 300);
      await setPosition(context, pos.lat, pos.lng, 5);
      await enterSeek(app, { quizStub: false });
      await page.waitForSelector('[data-screen="seek"] [data-role="distance"]');
      // 按鈕：回尋寶，沒有領卡
      await page.click('[data-role="manual-button"]');
      await page.waitForSelector('[data-screen="pick"]');
      await page.click('[data-role="back-button"]');
      await page.waitForSelector('[data-screen="seek"]');
      // 返回鍵
      await page.click('[data-role="manual-button"]');
      await page.waitForSelector('[data-screen="pick"]');
      await pressBack(page, 'seek');
      // 清單 → 答題 → 回尋寶鈕：退回清單，再退回尋寶
      await manualToQuiz(page, 5);
      await page.click('[data-role="back-button"]');
      await page.waitForSelector('[data-screen="pick"]');
      await page.click('[data-role="back-button"]');
      await page.waitForSelector('[data-screen="seek"]');
      assert.equal(await readProgress(page), null, '沒有領任何卡');
      assert.deepEqual(errors, []);
    }),
  },
  // ---- 破關動畫 ----
  {
    name: '破關：已收 19 個、答對最後一個 → 收進背包 → 破關畫面（羅盤校準完成、20 項寶物全部收齊、讀終章）→ 讀終章 → 故事含終章；返回鍵回到出發前檢查',
    fn: () => withApp(STORYFILL, async (app) => {
      const { page } = app;
      const errors = seekHasNoErrors(page);
      await seedProgress(page, N_STOPS - 1);
      await answerLastToFinale(app);
      const t0 = Date.now();
      assert.equal(await screenOf(page), 'finale', '收進背包後不回尋寶，直接進破關畫面');
      // 一開始在播：指針在轉、色帶還沒全亮，標題、數量、按鈕都還沒出現
      const start = await finaleLook(page);
      assert.ok(start.animations > 0, '一開始要在播動畫');
      assert.equal(start.needleAnimated, true, '指針在轉');
      assert.ok(start.lit < N_STOPS, `色帶一段一段亮起，一開始不會全亮（${start.lit}）`);
      assert.deepEqual([start.title, start.count, start.button], [false, false, false]);
      await expectFinaleText(page);
      // 不點畫面：約 4.2 秒後按鈕自己出現，約 5 秒全部播完
      await page.waitForSelector('[data-role="finale-story-button"]', { state: 'visible', timeout: 7000 });
      const waited = Date.now() - t0;
      assert.ok(waited > 3000, `按鈕要等指針停住、標題出現後才出現（${waited} ms）`);
      await page.waitForFunction(() => document.querySelector('[data-role="finale"]').getAnimations({ subtree: true }).length === 0,
        null, { timeout: 3000 });
      assert.deepEqual(await finaleLook(page), FINALE_END, '播完停在最後的靜止畫面');
      assert.equal(await screenOf(page), 'finale', '播完不會自己換畫面');
      await page.click('[data-role="finale-story-button"]');
      await page.waitForSelector('[data-screen="story"]');
      const text = await page.textContent('[data-screen="story"]');
      assert.ok(text.includes(ENDING), '故事畫面有終章');
      assert.ok(text.includes(`${N_STOPS} 張寶物卡都收齊了`));
      assert.equal((await readProgress(page)).collected.length, N_STOPS);
      await pressBack(page, 'preflight');
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '破關：點畫面任一處立刻顯示「讀終章」按鈕',
    fn: () => withApp(STORYFILL, async (app) => {
      const { page } = app;
      const errors = seekHasNoErrors(page);
      await seedProgress(page, N_STOPS - 1);
      await answerLastToFinale(app);
      const t0 = Date.now();
      const button = page.locator('[data-role="finale-story-button"]');
      assert.equal(await button.isVisible(), false, '還在播的時候看不到按鈕');
      assert.ok((await finaleLook(page)).animations > 0);
      await page.click('[data-role="finale-dial"]');
      await button.waitFor({ state: 'visible', timeout: 1000 });
      const waited = Date.now() - t0;
      assert.ok(waited < 3000, `點了就出現，不用等動畫（${waited} ms）`);
      assert.deepEqual(await finaleLook(page), FINALE_END, '點了直接是最後的靜止畫面');
      assert.equal(await screenOf(page), 'finale', '點畫面只跳過動畫，不換畫面');
      await page.click('[data-role="finale-title"]'); // 再點一次也不會換畫面
      assert.equal(await screenOf(page), 'finale');
      await button.click();
      await page.waitForSelector('[data-screen="story"]');
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '破關：已收齊後重新整理再按「繼續」→ 直接到故事，不再播破關；故事畫面的「再看一次破關動畫」可重播，讀終章後回到故事',
    fn: () => withApp(STORYFILL, async (app) => {
      const { page } = app;
      const errors = seekHasNoErrors(page);
      await seedProgressOnce(page, N_STOPS - 1);
      await recordScreens(page);
      await answerLastToFinale(app);
      assert.equal((await readProgress(page)).collected.length, N_STOPS);
      await page.reload();
      await page.waitForSelector('[data-screen="preflight"]');
      assert.equal((await page.textContent('[data-role="start-button"]')).trim(), '繼續');
      await page.click('[data-role="start-button"]');
      await page.waitForSelector('[data-screen="story"]');
      await page.waitForTimeout(300);
      const seen = await page.evaluate(() => window.__screens);
      assert.ok(!seen.includes('finale'), `重新整理後不再播破關（掛過：${seen.join(' → ')}）`);
      assert.equal(await screenOf(page), 'story');
      assert.ok((await page.textContent('[data-screen="story"]')).includes(ENDING));
      // 重播：從頭播（指針在轉、按鈕還沒出現），讀終章後回到故事
      const replay = page.locator('[data-role="replay-finale-button"]');
      assert.equal((await replay.textContent()).trim(), '再看一次破關動畫');
      await replay.click();
      await page.waitForSelector('[data-role="finale"]');
      const look = await finaleLook(page);
      assert.equal(look.needleAnimated, true, '重播也從頭播');
      assert.equal(look.button, false);
      await expectFinaleText(page);
      await finaleToStory(page);
      assert.ok((await page.textContent('[data-screen="story"]')).includes(ENDING));
      // 重播沒有多留一層：返回鍵回到出發前檢查（不是破關畫面，也不是另一層故事）
      await pressBack(page, 'preflight');
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '破關：prefers-reduced-motion 時一開始就是最後的靜止畫面',
    fn: () => withApp(STORYFILL, async (app) => {
      const { page } = app;
      const errors = seekHasNoErrors(page);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await seedProgress(page, N_STOPS - 1);
      await answerLastToFinale(app);
      assert.deepEqual(await finaleLook(page), FINALE_END, '沒有動畫，一進來就是最後的靜止畫面');
      await expectFinaleText(page);
      await page.click('[data-role="finale-story-button"]');
      await page.waitForSelector('[data-screen="story"]');
      assert.ok((await page.textContent('[data-screen="story"]')).includes(ENDING));
      assert.deepEqual(errors, []);
    }),
  },
  // ================= Task 8：模擬定位（網址參數）=================
  // 瀏覽器本身的定位一律設在「很遠的地方」（尋寶 1 南方 5 公里）：畫面若顯示的是模擬位置，就證明沒有用到它。
  {
    name: '模擬：?gps=stop:5&start=seek → 尋寶 5 的答題；答對後 localStorage 的真進度原封不動',
    fn: () => withApp(FILLED, async (app) => {
      const { page, context, server } = app;
      const errors = seekHasNoErrors(page);
      await placeSouth(context, 5000);
      await seedProgress(page, 3); // 手機上真正的進度：已收 1–3
      await page.goto(`${server.url}?gps=stop:5&start=seek`);
      await page.waitForSelector('[data-screen="quiz"]');
      assert.equal(await stopTitle(page), titleOf(stopById(5)));
      await optionFor(page, stopById(5).photo).click();
      await page.waitForSelector('[data-screen="card"]');
      await clickCollect(page);
      await page.waitForSelector('[data-screen="seek"]');
      // 真進度沒被碰（答對、領卡都只動記憶體）
      assert.deepEqual(await readProgress(page), { version: 1, collected: [1, 2, 3] });
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '模擬：?gps=stop:5&dist=30&got=1-4 → 出發前檢查顯示「定位可用」、按鈕「繼續」；進去後距離約 30 公尺',
    fn: () => withApp(FILLED, async (app) => {
      const { page, context, server } = app;
      const errors = seekHasNoErrors(page);
      await placeSouth(context, 5000);
      await seedProgress(page, 2);
      await page.goto(`${server.url}?gps=stop:5&dist=30&got=1-4`);
      await page.waitForSelector('[data-screen="preflight"]');
      await page.waitForFunction(() =>
        document.querySelector('[data-role="geolocation-status"]').textContent.includes('定位可用'));
      assert.equal((await page.textContent('[data-role="start-button"]')).trim(), '繼續');
      assert.equal(await page.locator('[data-role="storage-notice"]').count(), 0);
      await page.click('[data-role="start-button"]');
      await page.waitForSelector('[data-screen="seek"]');
      const fix = offsetPoint(stopById(5), 30, 0);
      const target = expectTarget([1, 2, 3, 4], fix);
      assert.equal(target.id, 5, '站在尋寶 5 北方 30 公尺，已收 1–4 → 目標是尋寶 5');
      await page.waitForSelector('[data-screen="seek"] [data-role="distance"]');
      const shown = formatDistance(haversineMeters(stopById(5), fix));
      assert.equal(await distanceText(page), `距離目標約 ${shown}`);
      assert.match(shown, /^(29|30|31) 公尺$/);
      assert.deepEqual(await readProgress(page), { version: 1, collected: [1, 2] }, '真進度沒被碰');
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '模擬：?gps=stop:5&dist=30&heading=0&start=seek → 盤面有北東南西與箭頭',
    fn: () => withApp(FILLED, async (app) => {
      const { page, context, server } = app;
      const errors = seekHasNoErrors(page);
      await placeSouth(context, 5000);
      await page.goto(`${server.url}?gps=stop:5&dist=30&heading=0&start=seek`);
      await page.waitForSelector('[data-screen="seek"] [data-role="distance"]');
      await page.waitForSelector('[data-role="arrow"] text');
      assert.equal(await page.locator('[data-role="arrow"].dim').count(), 0, '盤面不變暗');
      assert.deepEqual(
        await page.locator('[data-role="arrow"] text').evaluateAll((a) => a.map((n) => n.textContent.trim())),
        ['北', '東', '南', '西'],
      );
      assert.ok(await page.locator('[data-role="arrow"] .needle *').count() > 0, '有目標箭頭');
      assert.equal(await page.locator('[data-role="compass-button"]:visible').count(), 0, '羅盤已授權，不再要求開啟');
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '模擬：?gps=abc 與 ?gps=stop:99 → 不當機、停在「定位中」、主控台有中文警告、localStorage 沒被讀寫',
    fn: () => withApp(FILLED, async (app) => {
      const { page, context, server } = app;
      const errors = seekHasNoErrors(page);
      const warnings = [];
      page.on('console', (m) => { if (m.type() === 'warning') warnings.push(m.text()); });
      await placeSouth(context, 5000);
      // 這個情境不預先寫入任何進度。頁面載入時就裝上 localStorage 計數器（存取與各方法呼叫都計數），最後檢查兩個計數都是 0
      await page.addInitScript(() => {
        const real = window.localStorage;
        window.__ls = { access: 0, calls: 0 };
        Object.defineProperty(window, 'localStorage', {
          configurable: true,
          get() { window.__ls.access += 1; return real; },
        });
        for (const name of ['getItem', 'setItem', 'removeItem', 'clear', 'key']) {
          const orig = Storage.prototype[name];
          Storage.prototype[name] = function (...args) { window.__ls.calls += 1; return orig.apply(this, args); };
        }
      });
      for (const query of ['?gps=abc', '?gps=stop:99']) {
        warnings.length = 0;
        await page.goto(server.url + query);
        await page.waitForSelector('[data-screen="preflight"]');
        await page.click('[data-role="start-button"]');
        await page.waitForSelector('[data-screen="seek"]');
        await page.waitForTimeout(400);
        assert.ok((await seekText(page)).includes('定位中…請走到開闊處'), query);
        assert.equal(await page.locator('[data-role="distance"]').count(), 0, query);
        assert.equal(warnings.length, 1, `${query}：一條警告，實得 ${JSON.stringify(warnings)}`);
        assert.ok(/[一-鿿]/.test(warnings[0]) && warnings[0].includes('gps'), warnings[0]);
        assert.deepEqual(await page.evaluate(() => window.__ls), { access: 0, calls: 0 }, `${query}：不讀也不寫 localStorage`);
      }
      assert.deepEqual(errors, []);
    }),
  },
  {
    name: '模擬：?got=1-3（沒有 gps）→ 一般模式，讀的是真進度',
    fn: () => withApp(FILLED, async (app) => {
      const { page, context, server } = app;
      const errors = seekHasNoErrors(page);
      await placeSouth(context, 5000);
      await seedProgress(page, 5);
      await page.goto(`${server.url}?got=1-3&start=seek&heading=0&dist=30`);
      await page.waitForSelector('[data-screen="preflight"]', { timeout: 8000 }); // start=seek 也被忽略
      assert.equal((await page.textContent('[data-role="start-button"]')).trim(), '繼續');
      await installCtxProbe(page);
      assert.deepEqual(await page.evaluate(() => window.__ctx.getProgress()), { version: 1, collected: [1, 2, 3, 4, 5] });
      assert.equal(await page.evaluate(() => window.__ctx.storageStatus), 'ok');
      assert.equal(await page.evaluate(() => window.__ctx.geolocation === navigator.geolocation), true, '用的是真的定位');
      assert.equal(await page.evaluate(() => window.__ctx.compass.status()), 'idle', '沒有模擬羅盤');
      assert.deepEqual(errors, []);
    }),
  },
];

async function main() {
  let passed = 0;
  let failed = 0;
  // 只跑名稱含指定字串的情境：E2E_ONLY=返回鍵 node tests/e2e/flow.mjs
  const only = process.env.E2E_ONLY;
  for (const { name, fn } of scenarios) {
    if (only && !name.includes(only)) continue;
    try {
      await fn();
      passed += 1;
      console.log(`PASS  ${name}`);
    } catch (err) {
      failed += 1;
      console.log(`FAIL  ${name}`);
      console.log(`      ${String(err && err.stack ? err.stack : err).split('\n').slice(0, 6).join('\n      ')}`);
    }
  }
  console.log(`${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

await main();
