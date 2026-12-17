// 進度狀態機：純邏輯、無 DOM；儲存由外部注入（StorageLike），瀏覽器與 node --test 皆可載入。

export const STORAGE_KEY = 'geo-field-progress-v1';

/**
 * @typedef {{version:1, collected:number[]}} Progress
 * @typedef {{getItem:(k:string)=>string|null, setItem:(k:string,v:string)=>void,
 *   removeItem:(k:string)=>void}} StorageLike
 */

/** @returns {Progress} */
export function createProgress() {
  return { version: 1, collected: [] };
}

/**
 * 領卡（不可變）。任何「存在於 stops 且還沒收」的 id 都接受，順序照收到的先後；
 * 不存在的編號或重複一律原樣回傳同一個物件。
 */
export function collect(progress, stopId, stops) {
  if (!stops.some((s) => s.id === stopId)) return progress;
  if (progress.collected.includes(stopId)) return progress;
  return { version: 1, collected: [...progress.collected, stopId] };
}

/** 全部寶物都收齊了（不看順序）。 */
export function isComplete(progress, stops) {
  return stops.every((s) => progress.collected.includes(s.id));
}

/** 合法存檔：每個編號都是目前資料裡有的整數 id、不重複；順序不限（相容舊的連號存檔）。 */
const isValidProgress = (o, stops) =>
  Boolean(o) && typeof o === 'object' && !Array.isArray(o) &&
  o.version === 1 && Array.isArray(o.collected) &&
  o.collected.length <= stops.length &&
  o.collected.every((v, i) =>
    Number.isInteger(v) && stops.some((s) => s.id === v) && o.collected.indexOf(v) === i);

/**
 * 讀取進度。永不丟例外：
 * ok 讀到合法進度；fresh 沒有存檔；corrupt 存檔壞掉（回全新進度）；
 * unavailable 沒有儲存空間或存取被拒（回全新進度）。
 * @param {StorageLike|null} storage
 * @param {{id:number}[]} stops 目前資料裡的寶物（用來檢查存檔裡的編號是否存在）
 */
export function loadProgress(storage, stops) {
  if (!storage) return { progress: createProgress(), status: 'unavailable' };
  let raw;
  try {
    raw = storage.getItem(STORAGE_KEY);
  } catch {
    return { progress: createProgress(), status: 'unavailable' };
  }
  if (raw === null || raw === undefined) {
    return { progress: createProgress(), status: 'fresh' };
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { progress: createProgress(), status: 'corrupt' };
  }
  if (!isValidProgress(parsed, stops)) {
    return { progress: createProgress(), status: 'corrupt' };
  }
  return {
    progress: { version: 1, collected: [...parsed.collected] },
    status: 'ok',
  };
}

/** 存檔；失敗（無儲存空間、額度滿等）回 false，不丟錯。 */
export function saveProgress(storage, progress) {
  if (!storage) return false;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(progress));
    return true;
  } catch {
    return false;
  }
}

/** 清除存檔；任何失敗都吞掉。 */
export function resetProgress(storage) {
  if (!storage) return;
  try {
    storage.removeItem(STORAGE_KEY);
  } catch {
    /* 無法清除時略過 */
  }
}
