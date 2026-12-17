// 目標選擇：依進度與目前定位挑「現在要找的寶物」。純函式，不依賴 DOM；瀏覽器與 node --test 皆可載入。

import { haversineMeters } from './geo.js';

/**
 * @typedef {{id:number, siteId:string, lat:number, lng:number}} Stop
 * @typedef {{id:string}} Site
 * @typedef {{lat:number, lng:number, accuracy:number}} Fix
 */

const isCollected = (progress, id) => progress.collected.includes(id);

/** 離 fix 最近的寶物（stops 不可為空）。距離相同取前面的。 */
function nearestTo(fix, stops) {
  let best = stops[0];
  let bestD = haversineMeters(fix, best);
  for (const s of stops.slice(1)) {
    const d = haversineMeters(fix, s);
    if (d < bestD) { best = s; bestD = d; }
  }
  return best;
}

/** 還沒收的寶物，依 data.stops 順序。 */
export function remainingStops(data, progress) {
  return data.stops.filter((s) => !isCollected(progress, s.id));
}

/**
 * 路線上的下一站：最遠到過的站（已收寶物所在站中，在 data.sites 順序最後面的）之後，
 * 第一個還有寶物的站。後面都收完了 → 還有寶物的站裡離 fix 最近的（fix 為 null 取路線最前面）。
 * 全部收完 → null。
 * @returns {Site|null}
 */
export function routeNextSite(data, progress, fix) {
  const left = remainingStops(data, progress);
  if (left.length === 0) return null;
  const siteIndex = (siteId) => data.sites.findIndex((s) => s.id === siteId);
  const hasLeft = (site) => left.some((s) => s.siteId === site.id);

  const reached = data.stops
    .filter((s) => isCollected(progress, s.id))
    .map((s) => siteIndex(s.siteId));
  const furthest = reached.length ? Math.max(...reached) : -1; // -1 ＝ 還沒出發

  const ahead = data.sites.slice(furthest + 1).find(hasLeft);
  if (ahead) return ahead;

  const candidates = data.sites.filter(hasLeft);
  if (!fix) return candidates[0] ?? null;
  let best = null;
  let bestD = Infinity;
  for (const site of candidates) {
    const d = haversineMeters(fix, nearestTo(fix, left.filter((s) => s.siteId === site.id)));
    if (d < bestD) { best = site; bestD = d; }
  }
  return best;
}

/**
 * 沒有定位時的目標：最後收到的寶物所在的站還有沒收的 → 其中 id 最小的；
 * 否則路線下一站裡 id 最小、還沒收的。全部收完 → null。
 * @returns {Stop|null}
 */
export function fallbackStop(data, progress) {
  const left = remainingStops(data, progress);
  if (left.length === 0) return null;
  const minId = (stops) => stops.reduce((a, b) => (b.id < a.id ? b : a));

  const lastId = progress.collected[progress.collected.length - 1];
  const last = data.stops.find((s) => s.id === lastId);
  if (last) {
    const sameSite = left.filter((s) => s.siteId === last.siteId);
    if (sameSite.length) return minId(sameSite);
  }
  const site = routeNextSite(data, progress, null);
  const inSite = site ? left.filter((s) => s.siteId === site.id) : [];
  return inSite.length ? minId(inSite) : null;
}

/**
 * 挑目標寶物；全部收完回 null。
 * @param {object} data 含 stops、sites
 * @param {{collected:number[]}} progress
 * @param {Fix|null} fix
 * @param {number|null} prevId 上一次的目標編號
 * @param {{arriveMeters:number, travelModeMeters:number, poorAccuracyMeters:number,
 *   retargetMarginMeters:number}} settings
 * @returns {Stop|null}
 */
export function pickTarget(data, progress, fix, prevId, settings) {
  const left = remainingStops(data, progress);
  if (left.length === 0) return null;
  const prev = left.find((s) => s.id === prevId) ?? null;

  if (!fix) return prev ?? fallbackStop(data, progress);

  const poor = !Number.isFinite(fix.accuracy) || fix.accuracy > settings.poorAccuracyMeters;
  if (poor && prev) return prev; // 精度差的定位不換目標

  const dist = new Map(left.map((s) => [s.id, haversineMeters(fix, s)]));
  const near = left.filter((s) => dist.get(s.id) < settings.travelModeMeters);

  if (near.length === 0) { // 在車上：前往路線下一站
    const site = routeNextSite(data, progress, fix);
    // 上一個目標就在這一站裡 → 沿用：車上只看大概的方向與距離，同一站內不隨車子移動換目標
    // （進入 travelModeMeters 以內後，由下面的黏著規則與最近的寶物接手）
    if (prev && prev.siteId === site.id) return prev;
    // 否則取該站離定位最近的
    return nearestTo(fix, left.filter((s) => s.siteId === site.id));
  }

  if (!poor) {
    const arrived = near.filter((s) => dist.get(s.id) < settings.arriveMeters);
    if (arrived.length) return nearestTo(fix, arrived);
  }
  const best = nearestTo(fix, near);
  if (prev && near.includes(prev) &&
      dist.get(best.id) >= dist.get(prev.id) - settings.retargetMarginMeters) {
    return prev;
  }
  return best;
}
