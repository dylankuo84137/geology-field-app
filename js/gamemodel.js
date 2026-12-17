// 遊戲介面用的純邏輯（無 DOM）：岩層色帶分段、路線圖節點狀態、路線上的位置比例。
// 資料全部來自 data/stops.json 與進度；老師改了定點數，這裡自然跟著變。

import { haversineMeters } from './geo.js';

/** 每個地點的定點總數（只算 siteId 在 sites 內的定點）。 */
function siteTotals(data) {
  const totals = new Map(data.sites.map((s) => [s.id, 0]));
  for (const stop of data.stops) {
    if (totals.has(stop.siteId)) totals.set(stop.siteId, totals.get(stop.siteId) + 1);
  }
  return totals;
}

/**
 * 岩層色帶分段：依 data.sites 順序，每個地點一段。
 * total 為 0 的地點略過；siteId 不在 sites 內的定點不計入。
 * @returns {{siteId:string, name:string, total:number, collected:number}[]}
 */
export function strataModel(data, progress) {
  const totals = siteTotals(data);
  const got = new Map(data.sites.map((s) => [s.id, 0]));
  const done = new Set(progress.collected);
  for (const stop of data.stops) {
    if (done.has(stop.id) && got.has(stop.siteId)) got.set(stop.siteId, got.get(stop.siteId) + 1);
  }
  return data.sites
    .filter((s) => totals.get(s.id) > 0)
    .map((s) => ({ siteId: s.id, name: s.name, total: totals.get(s.id), collected: got.get(s.id) }));
}

/**
 * 路線圖節點狀態：done＝該地點全部定點已領卡；next＝目標寶物所屬的地點（該地點已全收則仍是 done）；其餘 todo。
 * 目標為 null（全部領完）時 currentSiteId 為 null、沒有 next。沒有定點的地點不畫（與色帶一致）。
 * @param targetStop 尋寶畫面目前的目標寶物（js/target.js 的 pickTarget），或 null
 * @returns {{nodes:{siteId:string, name:string, state:'done'|'next'|'todo'}[], currentSiteId:string|null}}
 */
export function routeModel(data, progress, targetStop) {
  const currentSiteId =
    targetStop && data.sites.some((s) => s.id === targetStop.siteId) ? targetStop.siteId : null;
  const nodes = strataModel(data, progress).map((seg) => ({
    siteId: seg.siteId,
    name: seg.name,
    state: seg.collected >= seg.total ? 'done' : seg.siteId === currentSiteId ? 'next' : 'todo',
  }));
  return { nodes, currentSiteId };
}

/**
 * 「上一次領卡的定點 → 目標寶物」這段路上的位置比例（0–1）。
 * 算不出來（沒有起點、沒有定位、兩點重合、座標不是數字）回 null。
 */
export function legFraction(from, to, fix) {
  if (!from || !to || !fix) return null;
  const leg = haversineMeters(from, to);
  if (!(leg > 0)) return null;
  const f = 1 - haversineMeters(fix, to) / leg;
  if (!Number.isFinite(f)) return null;
  return Math.min(1, Math.max(0, f));
}

/**
 * 該地點是否收齊：至少有一個寶物，而且全部已收。沒有寶物的地點（或不存在的地點）不算收齊。
 * @returns {boolean}
 */
export function isSiteComplete(data, progress, siteId) {
  const mine = data.stops.filter((s) => s.siteId === siteId);
  if (mine.length === 0) return false;
  const done = new Set(progress.collected);
  return mine.every((s) => done.has(s.id));
}
