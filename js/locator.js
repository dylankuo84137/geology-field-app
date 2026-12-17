// 定位：包住 watchPosition，並在頁面回到前景（螢幕鎖定後喚醒）時自動重啟監聽。
// 可注入假的 geolocation／document 做單元測試；瀏覽器裡用預設值即可。

/**
 * @typedef {'denied'|'unavailable'|'timeout'} LocatorError
 * @typedef {{lat:number, lng:number, accuracy:number, timestamp:number}} Fix
 */

// 第一次定位在離線、剛出發或室內時可能要幾十秒，所以 timeout 給得長；
// 逾時只會回報 'timeout'，watchPosition 本身不會因此停掉。
const WATCH_OPTIONS = { enableHighAccuracy: true, maximumAge: 30000, timeout: 60000 };

const ERROR_NAMES = { 1: 'denied', 2: 'unavailable', 3: 'timeout' };

/**
 * @param {{geolocation?: Geolocation|null, document?: Document}} [opts]
 */
export function createLocator(opts = {}) {
  const geolocation = 'geolocation' in opts ? opts.geolocation : globalThis.navigator?.geolocation;
  const doc = 'document' in opts ? opts.document : globalThis.document;

  const fixListeners = new Set();
  const errorListeners = new Set();
  let running = false;
  let watchId = null;
  let latestFix = null;
  let latestError = null;

  // 訂閱者各自獨立：某一個丟錯或在回呼裡取消訂閱，都不影響其他人。
  const emit = (listeners, value) => {
    for (const cb of [...listeners]) {
      try {
        cb(value);
      } catch {
        /* 訂閱者的錯誤不該中斷定位 */
      }
    }
  };

  const onPosition = (pos) => {
    const c = pos.coords;
    latestFix = { lat: c.latitude, lng: c.longitude, accuracy: c.accuracy, timestamp: pos.timestamp };
    latestError = null;
    emit(fixListeners, latestFix);
  };

  const onFailure = (err) => {
    latestError = ERROR_NAMES[err && err.code] || 'unavailable';
    emit(errorListeners, latestError);
  };

  const clearWatch = () => {
    if (watchId !== null) {
      geolocation.clearWatch(watchId);
      watchId = null;
    }
  };

  const beginWatch = () => {
    clearWatch();
    if (!geolocation) {
      onFailure({ code: 2 });
      return;
    }
    watchId = geolocation.watchPosition(onPosition, onFailure, WATCH_OPTIONS);
  };

  // 手機鎖屏後瀏覽器可能悄悄停掉監聽；回到前景時清掉舊的、重開新的。hidden 時不用動。
  const onVisibility = () => {
    if (running && doc.visibilityState === 'visible') beginWatch();
  };

  const subscribe = (listeners) => (cb) => {
    listeners.add(cb);
    return () => listeners.delete(cb);
  };

  return {
    /** 開始持續定位；重複呼叫無作用。 */
    start() {
      if (running) return;
      running = true;
      doc?.addEventListener('visibilitychange', onVisibility);
      beginWatch();
    },
    stop() {
      if (!running) return;
      running = false;
      doc?.removeEventListener('visibilitychange', onVisibility);
      clearWatch();
    },
    /** @returns {() => void} 取消訂閱 */
    onFix: subscribe(fixListeners),
    /** @returns {() => void} 取消訂閱 */
    onError: subscribe(errorListeners),
    /** 目前最新的定位（還沒有則 null）；換畫面後的新訂閱者用它接續。 */
    lastFix: () => latestFix,
    /** 最近一次錯誤（之後成功定位則清掉）。 */
    lastError: () => latestError,
  };
}
