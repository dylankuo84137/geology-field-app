// 模擬定位（測試介面）：只在網址帶 gps 參數時啟動。純邏輯，不碰 DOM、不碰 localStorage。
import { offsetPoint } from './geo.js';

/**
 * @typedef {Object} SimConfig
 * @property {{lat:number, lng:number, accuracy:number}|null} fix 模擬的位置；null ＝ 永遠定不到位
 * @property {number|null} heading 模擬的羅盤朝向（[0,360)）；null ＝ 沒有羅盤
 * @property {number[]} collected 模擬開始時已收的寶物編號（遞增、不重複）
 * @property {'preflight'|'seek'} start 第一個畫面
 * @property {string[]} warnings 參數格式錯誤的說明（每條一句中文），由呼叫端印到主控台
 */

const DEFAULT_ACCURACY = 5;
const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)$/;

/** 嚴格數字：整串都是數字才算（Number('') 是 0、Number('1e999') 是 Infinity，都不要）。 */
function toNumber(text) {
  if (typeof text !== 'string' || !NUMBER.test(text.trim())) return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}

/** got 清單：逗號分隔，每項是「編號」或「起-迄」。回傳遞增、不重複、且存在於資料的編號。 */
function parseCollected(text, stops, warnings) {
  const ids = new Set(stops.map((s) => s.id));
  const picked = new Set();
  const unknown = [];
  for (const raw of text.split(',')) {
    const token = raw.trim();
    if (token === '') continue;
    const range = /^(\d+)-(\d+)$/.exec(token);
    const single = /^\d+$/.test(token);
    if (!range && !single) {
      warnings.push(`網址參數 got 裡的「${token}」看不懂（要寫編號或區間，例如 1-7,9），已忽略。`);
      continue;
    }
    const from = Number(range ? range[1] : token);
    const to = Number(range ? range[2] : token);
    if (from > to) {
      warnings.push(`網址參數 got 裡的「${token}」區間的起點比終點大，已忽略。`);
      continue;
    }
    // 只走過資料裡有的編號，區間再大也不會卡住；區間內有編號不在資料裡就算超出範圍
    let found = 0;
    for (const id of ids) {
      if (id >= from && id <= to) {
        picked.add(id);
        found += 1;
      }
    }
    const missing = found < to - from + 1;
    if (missing) unknown.push(token);
  }
  if (unknown.length > 0) {
    warnings.push(`網址參數 got 裡的 ${unknown.join('、')} 超出寶物編號範圍，不存在的編號已忽略。`);
  }
  return [...picked].sort((a, b) => a - b);
}

/**
 * 解析網址的查詢字串。沒有 gps 參數 → null（一般模式）。
 * 有 gps 就是模擬模式：格式錯的項目忽略（改用預設值）並加一條中文警告。
 * @param {string} search location.search（有沒有開頭的 ? 都可以）
 * @param {{id:number, lat:number, lng:number}[]} stops
 * @returns {SimConfig|null}
 */
export function parseSim(search, stops) {
  const params = new URLSearchParams(search);
  if (!params.has('gps')) return null;
  const warnings = [];
  const gps = params.get('gps').trim();

  // 位置
  let base = null; // { lat, lng }
  let isStop = false;
  const stopMatch = /^stop:(.*)$/.exec(gps);
  if (stopMatch) {
    isStop = true;
    const target = /^\d+$/.test(stopMatch[1]) ? stops.find((s) => s.id === Number(stopMatch[1])) : undefined;
    if (target) base = { lat: target.lat, lng: target.lng };
    else warnings.push(`網址參數 gps=${gps} 找不到這個寶物（要寫 stop:編號），這次不提供定位。`);
  } else {
    const parts = gps.split(',');
    const lat = parts.length === 2 ? toNumber(parts[0]) : null;
    const lng = parts.length === 2 ? toNumber(parts[1]) : null;
    if (lat !== null && lng !== null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) base = { lat, lng };
    else warnings.push(`網址參數 gps=${gps} 看不懂（要寫「緯度,經度」或 stop:編號），這次不提供定位。`);
  }

  // dist / dir：只配 stop:N
  if (isStop) {
    let dist = 0;
    let dir = 0;
    if (params.has('dist')) {
      const n = toNumber(params.get('dist'));
      if (n !== null && n >= 0) dist = n;
      else warnings.push(`網址參數 dist=${params.get('dist')} 看不懂（要寫 0 以上的公尺數），已忽略。`);
    }
    if (params.has('dir')) {
      const n = toNumber(params.get('dir'));
      if (n !== null) dir = n;
      else warnings.push(`網址參數 dir=${params.get('dir')} 看不懂（要寫方位角度數，0＝北、90＝東），已忽略。`);
    }
    if (base && dist > 0) base = offsetPoint(base, dist, dir);
  } else {
    for (const name of ['dist', 'dir']) {
      if (params.has(name)) warnings.push(`網址參數 ${name} 只能和 gps=stop:編號 一起用，已忽略。`);
    }
  }

  // acc
  let accuracy = DEFAULT_ACCURACY;
  if (params.has('acc')) {
    const n = toNumber(params.get('acc'));
    if (n !== null && n > 0) accuracy = n;
    else warnings.push(`網址參數 acc=${params.get('acc')} 看不懂（要寫大於 0 的公尺數），改用預設 ${DEFAULT_ACCURACY}。`);
  }

  // heading
  let heading = null;
  if (params.has('heading')) {
    const n = toNumber(params.get('heading'));
    if (n !== null) heading = ((n % 360) + 360) % 360;
    else warnings.push(`網址參數 heading=${params.get('heading')} 看不懂（要寫方位角度數），當成沒有羅盤。`);
  }

  // got
  const collected = params.has('got') ? parseCollected(params.get('got'), stops, warnings) : [];

  // start
  let start = 'preflight';
  if (params.has('start')) {
    if (params.get('start') === 'seek') start = 'seek';
    else warnings.push(`網址參數 start=${params.get('start')} 看不懂（只有 start=seek），照一般流程從出發前檢查開始。`);
  }

  return {
    fix: base ? { lat: base.lat, lng: base.lng, accuracy } : null,
    heading,
    collected,
    start,
    warnings,
  };
}

/**
 * 與 navigator.geolocation 同形的假定位。有 fix：每次監聽或單次查詢都非同步回一次固定位置；
 * fix 為 null：永遠不回應（成功、失敗回呼都不叫），畫面會一直停在「定位中」。
 * @param {{lat:number, lng:number, accuracy:number}|null} fix
 */
export function createSimGeolocation(fix) {
  let nextId = 1;
  const pending = new Map(); // watch id -> timer
  const position = () => ({
    coords: { latitude: fix.lat, longitude: fix.lng, accuracy: fix.accuracy },
    timestamp: Date.now(),
  });
  return {
    watchPosition(success) {
      const id = nextId++;
      if (fix) {
        pending.set(id, setTimeout(() => {
          pending.delete(id);
          success(position());
        }, 0));
      }
      return id;
    },
    clearWatch(id) {
      clearTimeout(pending.get(id));
      pending.delete(id);
    },
    getCurrentPosition(success) {
      if (fix) setTimeout(() => success(position()), 0);
    },
  };
}

/**
 * 與 createCompass() 同形的假羅盤。有 heading：視為已授權，朝向固定；沒有：視為沒有羅盤。
 * @param {number|null} heading
 */
export function createSimCompass(heading) {
  const has = Number.isFinite(heading);
  return {
    isSupported: () => has,
    status: () => (has ? 'granted' : 'unavailable'),
    lastHeading: () => (has ? heading : null),
    async start() {
      return has ? 'granted' : 'unavailable';
    },
    stop() {},
    /** 有朝向時，訂閱後非同步送一次（和真羅盤的事件一樣不在訂閱當下同步送）。 */
    onHeading(cb) {
      if (!has) return () => {};
      const timer = setTimeout(() => cb(heading), 0);
      return () => clearTimeout(timer);
    },
  };
}

/**
 * 只存在記憶體的 Storage：給模擬模式用，不碰 localStorage。
 * @param {Record<string, unknown>} [initial] 初始內容；非字串的值存成 JSON
 */
export function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
  };
}
