// 出發前檢查頁：環境警告、離線資料狀態、定位權限狀態。
import { detectEnvironment } from '../env.js';
import { getState, subscribe, offlineReady, applyUpdate } from '../offline.js';
import { heroCompass } from '../ui/art.js';

const STORAGE_NOTICES = {
  corrupt: '之前存在手機裡的進度讀不出來，已從第 1 關重新開始。',
  unavailable: '這支手機沒辦法存進度，這次開著的時候照常玩，但關掉頁面後進度不會保留。',
};

const el = (tag, attrs = {}, text) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (text !== undefined) node.textContent = text;
  return node;
};

const OFFLINE_UNAVAILABLE =
  '這個瀏覽器或這種開啟方式不能把資料存起來離線使用（常見原因：網址不是 https、用了無痕視窗、或瀏覽器太舊）。' +
  '請改用 Safari 或 Chrome，用一般（非無痕）視窗開啟 https 網址；沒辦法的話，出發前先確認山上有訊號。';

const GEO_TEXT = {
  ok: ['ok', '定位可用'],
  denied: ['warn', '定位被拒絕，請到手機設定允許定位'],
  unavailable: ['warn', '這支手機或這個瀏覽器目前無法定位，到了現場請用「GPS 卡住了？直接答題」。'],
  timeout: ['muted', '定位已允許，但這裡暫時找不到位置（在室內很常見），到戶外開闊處會比較準。'],
};

/** 只問一次現在能不能定位（會順便觸發授權詢問）；不留下持續監聽。回傳取消函式。 */
function checkGeolocation(panel, geolocation) {
  let disposed = false;
  const show = (key) => {
    if (disposed) return;
    const [cls, text] = GEO_TEXT[key];
    panel.replaceChildren(el('h2', {}, '定位權限'), el('p', { class: `status ${cls}` }, text));
  };
  if (!geolocation) {
    show('unavailable');
    return () => {};
  }
  try {
    geolocation.getCurrentPosition(
      () => show('ok'),
      (err) => show(err && err.code === 1 ? 'denied' : err && err.code === 3 ? 'timeout' : 'unavailable'),
      { enableHighAccuracy: false, maximumAge: 60000, timeout: 20000 },
    );
  } catch {
    show('unavailable');
  }
  return () => {
    disposed = true; // 離開頁面後才回來的結果直接忽略
  };
}

/** 依目前狀態重畫「離線資料」區塊。 */
function renderOffline(panel, sw, info) {
  const nodes = [el('h2', {}, '離線資料')];
  if (!sw.supported) {
    nodes.push(el('p', { class: 'status warn', 'data-role': 'offline-unavailable' }, OFFLINE_UNAVAILABLE));
  } else if (info.ready) {
    nodes.push(el('p', { class: 'status ok' }, `離線資料已存好（版本 ${info.version}）`));
  } else {
    nodes.push(el('p', { class: 'status warn' }, '尚未存好，請連上 Wi-Fi 並保持此頁開啟'));
    if (info.total) nodes.push(el('p', { class: 'muted' }, `已存 ${info.cached}／${info.total}`));
    if (sw.failed) nodes.push(el('p', { class: 'muted' }, '存放時出了問題，請重新整理頁面再試一次。'));
  }
  if (sw.supported && sw.waiting) {
    const update = el('div', { class: 'update', 'data-role': 'update-available' });
    const button = el('button', { type: 'button', class: 'btn secondary', 'data-role': 'update-button' }, '更新');
    button.addEventListener('click', () => {
      button.disabled = true;
      button.textContent = '更新中…';
      applyUpdate(sw.waiting);
    });
    update.append(
      el('p', { class: 'status warn' }, '有新版本'),
      el('p', { class: 'muted' }, '請在有 Wi-Fi 的地方按「更新」，更新後頁面會自動重新整理。'),
      button,
    );
    nodes.push(update);
  }
  panel.replaceChildren(...nodes);
}

export function mount(root, ctx) {
  const env = detectEnvironment({
    userAgent: navigator.userAgent,
    standalone: window.matchMedia?.('(display-mode: standalone)').matches === true ||
      navigator.standalone === true,
  });
  const hasProgress = ctx.getProgress().collected.length > 0;

  const screen = el('main', { class: 'screen preflight' });

  // 內建瀏覽器警告放在最前面（主視覺與標題之前），一定在第一屏內
  if (env.inAppBrowser) {
    const warn = el('section', { class: 'warning', role: 'alert', 'data-role': 'in-app-warning' });
    warn.append(
      el('p', { class: 'warning-title' }, '請改用 Safari 或 Chrome 開啟'),
      el('p', {}, '你現在是在 LINE、Facebook 或 Instagram 裡面開啟這個頁面。這種內建瀏覽器可能無法定位，也不能離線使用。'),
      el('p', {}, env.isIOS
        ? '請按右下角或右上角的選單，選「用 Safari 開啟」。'
        : '請按右上角的選單，選「用其他瀏覽器開啟」，再選 Chrome。'),
    );
    screen.append(warn);
  }

  // 首頁主視覺（js/ui/art.js）；警告之後，才不會把警告擠到畫面下方
  const heroSlot = el('div', { class: 'hero-slot' });
  heroSlot.append(heroCompass());
  screen.append(heroSlot, el('h1', {}, '出發前檢查'));

  const storageText = STORAGE_NOTICES[ctx.storageStatus];
  if (storageText) {
    screen.append(el('p', { class: 'notice', 'data-role': 'storage-notice' }, storageText));
  }

  const offline = el('section', { class: 'panel', 'data-role': 'offline-status' });
  offline.append(el('h2', {}, '離線資料'), el('p', { class: 'status muted' }, '離線資料檢查中…'));
  const geo = el('section', { class: 'panel', 'data-role': 'geolocation-status' });
  geo.append(el('h2', {}, '定位權限'), el('p', { class: 'status muted' }, '檢查中…'));
  screen.append(offline, geo);

  if (!env.isStandalone && !env.inAppBrowser) {
    const tip = el('section', { class: 'panel', 'data-role': 'install-tip' });
    tip.append(
      el('h2', {}, '建議加到主畫面'),
      el('p', {}, '加到主畫面後，像一般 App 一樣一點就開，也比較不會被瀏覽器清掉資料。'),
    );
    screen.append(tip);
  }

  const start = el('button', { type: 'button', class: 'btn', 'data-role': 'start-button' },
    hasProgress ? '繼續' : '開始');
  start.addEventListener('click', () => ctx.go('seek'));
  const help = el('a', { href: '#', class: 'btn secondary', 'data-role': 'help-link' },
    '如何下載離線地圖與加到主畫面');
  help.addEventListener('click', (e) => {
    e.preventDefault();
    ctx.go('help');
  });
  screen.append(start, help);

  root.append(screen);

  // 離線狀態：狀態改變時重畫；還沒存好時每秒重查一次，看著「已存 N／M」往上跳。
  // 查詢進行中若又收到狀態變化（例如 register() 稍後才完成、等待中的新版才浮現），
  // 標記 dirty，查完立刻用最新狀態再畫一次，不能漏。
  let disposed = false;
  let timer = null;
  let running = false;
  let dirty = false;
  const refresh = async () => {
    if (running) {
      dirty = true;
      return;
    }
    running = true;
    try {
      do {
        dirty = false;
        const info = await offlineReady();
        if (disposed) return;
        const sw = getState(); // 在 await 之後讀，才是最新的
        renderOffline(offline, sw, info);
        clearTimeout(timer);
        if (sw.supported && !info.ready) timer = setTimeout(refresh, 1000);
      } while (dirty);
    } finally {
      running = false;
    }
  };
  const unsubscribe = subscribe(refresh);
  refresh();
  const stopGeoCheck = checkGeolocation(geo, ctx.geolocation);
  return () => {
    disposed = true;
    stopGeoCheck();
    clearTimeout(timer);
    unsubscribe();
  };
}
