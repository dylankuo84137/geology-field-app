// Service Worker 註冊與離線狀態。這個模組不得丟出例外，也不得讓 App 其餘部分壞掉：
// 沒有 Service Worker 的環境（非 https、無痕模式、舊瀏覽器、內建瀏覽器）照樣可以玩，只是不能離線。

const state = {
  supported: typeof navigator !== 'undefined' && 'serviceWorker' in navigator,
  failed: false, // 第一次安裝失敗（有檔案抓不到），沒有可用的舊版
  controller: false,
  waiting: null,
};
const listeners = new Set();
let started = null;

const snapshot = () => ({ ...state });
function emit() {
  for (const fn of listeners) {
    try { fn(snapshot()); } catch { /* 畫面的錯不該影響這裡 */ }
  }
}

/** 目前狀態：{supported, failed, controller, waiting}。 */
export const getState = snapshot;

/** 狀態改變時呼叫 fn(state)；回傳取消訂閱的函式。 */
export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function watch(reg) {
  const sync = () => {
    state.controller = Boolean(navigator.serviceWorker.controller);
    state.waiting = reg.waiting || null;
    emit();
  };
  const track = (worker) => {
    if (!worker) return;
    worker.addEventListener('statechange', () => {
      if (worker.state === 'redundant' && !reg.active) state.failed = true;
      sync();
    });
  };
  track(reg.installing);
  reg.addEventListener('updatefound', () => {
    track(reg.installing);
    sync();
  });
  navigator.serviceWorker.addEventListener('controllerchange', sync);
  sync();
}

/**
 * 註冊 Service Worker（只做一次）。不會丟出例外。
 * @returns {Promise<{controller:boolean, waiting:ServiceWorker|null}>}
 */
export function registerServiceWorker() {
  if (!started) {
    started = (async () => {
      if (state.supported) {
        try {
          const reg = await navigator.serviceWorker.register(new URL('sw.js', document.baseURI).href);
          watch(reg);
        } catch {
          state.supported = false; // 無痕模式或被封鎖：當作不支援
        }
      }
      emit();
      return { controller: state.controller, waiting: state.waiting };
    })();
  }
  return started;
}

/**
 * 離線資料是否已完整存好。讀的是目前生效的那一版快取，不會丟出例外。
 * @returns {Promise<{ready:boolean, cached:number, total:number, version:string}>}
 */
export async function offlineReady() {
  const none = { ready: false, cached: 0, total: 0, version: '' };
  try {
    if (typeof caches === 'undefined' || !state.supported) return none;
    // 已被 Service Worker 控制時，這裡讀到的是快取裡的那一份（即目前生效的版本）
    const res = await fetch(new URL('precache.json', document.baseURI), { cache: 'no-store' });
    if (!res.ok) return none;
    const { version, files } = await res.json();
    if (typeof version !== 'string' || !Array.isArray(files)) return none;
    const name = `geo-${version}`;
    if (!(await caches.has(name))) return { ...none, total: files.length, version };
    const cache = await caches.open(name);
    const hits = await Promise.all(files.map(async (f) =>
      Boolean(await cache.match(new URL(f, document.baseURI), { ignoreSearch: true, ignoreVary: true }))));
    const cached = hits.filter(Boolean).length;
    return { ready: files.length > 0 && cached === files.length, cached, total: files.length, version };
  } catch {
    return none;
  }
}

/** 套用等待中的新版：請它接手，接手後重新整理頁面。 */
export function applyUpdate(waiting) {
  if (!waiting) return;
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloaded) return;
    reloaded = true;
    location.reload();
  });
  waiting.postMessage({ type: 'SKIP_WAITING' });
}
