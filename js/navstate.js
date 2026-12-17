// 純函式：由定位點與目標算出導航狀態。數字門檻全部來自傳入的 settings。
import { haversineMeters, bearingDegrees } from './geo.js';

/**
 * @typedef {{lat:number, lng:number, accuracy:number, timestamp:number}} Fix
 * @typedef {{kind:'no-fix'|'travel'|'approach'|'near'|'arrived',
 *   distance:number|null, bearing:number|null, accuracy:number|null,
 *   poorAccuracy:boolean}} NavState
 */

/**
 * 距離 < arriveMeters → arrived；< nearHintMeters → near；
 * < travelModeMeters → approach；否則 travel。無定位 → no-fix。
 * poorAccuracy：accuracy > poorAccuracyMeters，或 accuracy 不是有限數字。
 * @param {Fix|null} fix
 * @param {{lat:number,lng:number}} target
 * @param {{arriveMeters:number, nearHintMeters:number,
 *   travelModeMeters:number, poorAccuracyMeters:number}} settings
 * @returns {NavState}
 */
export function computeNavState(fix, target, settings) {
  if (!fix) {
    return {
      kind: 'no-fix',
      distance: null,
      bearing: null,
      accuracy: null,
      poorAccuracy: false,
    };
  }
  const distance = haversineMeters(fix, target);
  const bearing = bearingDegrees(fix, target);
  let kind;
  if (distance < settings.arriveMeters) kind = 'arrived';
  else if (distance < settings.nearHintMeters) kind = 'near';
  else if (distance < settings.travelModeMeters) kind = 'approach';
  else kind = 'travel';
  const accuracy = Number.isFinite(fix.accuracy) ? fix.accuracy : null;
  const poorAccuracy =
    accuracy === null || accuracy > settings.poorAccuracyMeters;
  return { kind, distance, bearing, accuracy, poorAccuracy };
}

/**
 * 箭頭旋轉角：目標方位減手機朝向，正規化到 [0, 360)。任一為 null 回 null。
 * @param {number|null} bearing
 * @param {number|null} heading
 * @returns {number|null}
 */
export function arrowRotation(bearing, heading) {
  if (bearing == null || heading == null) return null;
  return (((bearing - heading) % 360) + 360) % 360;
}

/**
 * 羅盤盤面的兩個角度：外圈（刻度與北東南西）轉到負的手機朝向，北才指向真正的北；
 * 目標箭頭沿用 arrowRotation。任一為 null（沒有朝向資料）回 null。
 * @param {number|null} bearing
 * @param {number|null} heading
 * @returns {{ring:number, needle:number}|null}
 */
export function dialAngles(bearing, heading) {
  if (bearing == null || heading == null) return null;
  return {
    ring: (((-heading % 360) + 360) % 360),
    needle: arrowRotation(bearing, heading),
  };
}

/**
 * 把「目標角」（[0,360)）接到前一個累積角上，走最短的那一邊（變化不超過 180 度）。
 * 359 -> 1 回 361（+2）、1 -> 359 回 -1（-2）；剛好差 180 固定走負方向。
 * 前值為 null（第一次、或收起後重新出現）則原樣採用目標角。
 * CSS 的 transition 吃的是累積角，所以指針跨過北方時不會倒轉整圈。
 */
export function unwrapAngle(prev, target) {
  if (prev == null) return target;
  const delta = ((((target - prev) % 360) + 360 + 180) % 360) - 180;
  return prev + delta;
}

/** 「確定走開」至少要連續幾次在外面的定位。 */
export const LEAVE_MIN_SAMPLES = 2;
/** 第一次到最後一次在外面的定位，至少要相隔幾毫秒。 */
export const LEAVE_MIN_MS = 5000;
/** 重新排程時多等的毫秒數：計時器常比 Date.now() 早一兩毫秒觸發，多等一點才不會又差一點點。 */
export const LEAVE_RECHECK_MARGIN_MS = 50;

/**
 * 自動進入答題後，判斷學生是不是確定走開了（純函式，時間由呼叫端傳入）。
 * - fix 為 null、或精度差（不是有限數字、或 > poorAccuracyMeters）：整個跳過，狀態不變、left:false。
 * - 「在外面」＝ 距離減精度仍大於 nearHintMeters（定位會飄，扣掉誤差還在外面才算）。
 * - 不在外面 → 歸零重算；在外面 → count + 1，第一次在外面的時間記進 firstMs。
 * - left ＝ count 到 LEAVE_MIN_SAMPLES 以上，而且 firstMs 到 nowMs 至少 LEAVE_MIN_MS。
 * @param {{count:number, firstMs:number|null}} state 初始 { count: 0, firstMs: null }
 * @param {Fix|null} fix
 * @param {{lat:number,lng:number}} stop
 * @param {{nearHintMeters:number, poorAccuracyMeters:number}} settings
 * @param {number} nowMs
 * @returns {{state:{count:number, firstMs:number|null}, left:boolean}}
 */
export function stepLeave(state, fix, stop, settings, nowMs) {
  if (!fix || !Number.isFinite(fix.accuracy) || fix.accuracy > settings.poorAccuracyMeters) {
    return { state, left: false };
  }
  if (haversineMeters(fix, stop) - fix.accuracy <= settings.nearHintMeters) {
    return { state: { count: 0, firstMs: null }, left: false };
  }
  const firstMs = state.firstMs ?? nowMs;
  const next = { count: state.count + 1, firstMs };
  return { state: next, left: next.count >= LEAVE_MIN_SAMPLES && nowMs - firstMs >= LEAVE_MIN_MS };
}

/**
 * 判斷還沒走開時，要不要、等多久再用最後一次定位重新判斷一次（純函式，時間由呼叫端傳入）。
 * 有在外面的樣本（count >= 1）而且距第一次還不到 LEAVE_MIN_MS → 回剩餘毫秒加 LEAVE_RECHECK_MARGIN_MS；
 * 否則回 null（沒有樣本，或已滿 5 秒：不再排程，等下一次定位自然會判斷，避免空轉）。
 * @param {{count:number, firstMs:number|null}} state
 * @param {number} nowMs
 * @returns {number|null}
 */
export function leaveRecheckDelay(state, nowMs) {
  if (state.count < 1 || state.firstMs === null) return null;
  const remaining = LEAVE_MIN_MS - (nowMs - state.firstMs);
  return remaining > 0 ? remaining + LEAVE_RECHECK_MARGIN_MS : null;
}
