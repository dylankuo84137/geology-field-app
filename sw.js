// 離線快取。所有路徑相對於這支檔案所在的範圍（scope），所以放在 GitHub Pages 子路徑也能用。
// 下一行由 `npm run build` 自動改寫成目前的版本號，請勿手改。
const VERSION = 'e68f86f2';
const CACHE = `geo-${VERSION}`;
const PRECACHE_URL = new URL('precache.json', self.registration.scope).href;

// 安裝：把清單上的檔案全部存進 geo-<版本>。任何一個失敗就讓安裝失敗，
// 舊版 Service Worker 與舊快取留著繼續用（只存一半的快取比沒有更糟）。
self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const res = await fetch(PRECACHE_URL, { cache: 'reload' });
    if (!res.ok) throw new Error(`precache.json ${res.status}`);
    const manifest = await res.clone().json();
    if (manifest.version !== VERSION) {
      // 伺服器上的 sw.js 與 precache.json 不是同一版（例如發布到一半），不要裝。
      throw new Error(`版本不一致：sw.js ${VERSION}、precache.json ${manifest.version}`);
    }
    const existedBefore = await caches.has(CACHE);
    const cache = await caches.open(CACHE);
    try {
      await Promise.all(manifest.files.map(async (file) => {
        const url = new URL(file, self.registration.scope).href;
        const response = await fetch(url, { cache: 'reload' });
        if (!response.ok) throw new Error(`${file} ${response.status}`);
        await cache.put(url, response);
      }));
      // 把清單本身也存起來，頁面離線時才讀得到版本號與檔案總數
      await cache.put(PRECACHE_URL, res);
    } catch (err) {
      if (!existedBefore) await caches.delete(CACHE);
      throw err;
    }
    // 不呼叫 skipWaiting：新版先等著。學生在出發前檢查頁按「更新」會立刻啟用；沒按的話，
    // 等所有分頁（或主畫面 App）都關掉、下次重新開啟時也會換成新版。
  })());
});

// 啟用：刪掉其他版本的快取，並立刻接管已開啟的頁面（第一次安裝後不用再重新整理）。
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names
      .filter((name) => name.startsWith('geo-') && name !== CACHE)
      .map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

// 只有出發前檢查頁的「更新」按鈕會送這個訊息。
self.addEventListener('message', (event) => {
  const data = event.data;
  if (data === 'SKIP_WAITING' || (data && data.type === 'SKIP_WAITING')) self.skipWaiting();
});

// 快取優先。只處理同源的 GET；其他請求原樣放行。
self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  if (new URL(request.url).origin !== self.location.origin) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(request, { ignoreSearch: true, ignoreVary: true });
    if (hit) return hit;
    if (request.mode === 'navigate') {
      const index = await cache.match(new URL('index.html', self.registration.scope).href);
      if (index) return index;
    }
    return fetch(request);
  })());
});
