// 純函式：距離、方位、顯示格式、地圖網址。不依賴 DOM 或 Node 專屬 API。

const EARTH_RADIUS_M = 6371008.8;
const toRad = (deg) => (deg * Math.PI) / 180;
const toDeg = (rad) => (rad * 180) / Math.PI;

/** 兩點大圓距離（公尺）。 */
export function haversineMeters(a, b) {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** 從 from 看向 to 的方位角，0–360（不含 360），正北 0、順時針。 */
export function bearingDegrees(from, to) {
  const phi1 = toRad(from.lat);
  const phi2 = toRad(to.lat);
  const dLng = toRad(to.lng - from.lng);
  const y = Math.sin(dLng) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLng);
  const deg = (toDeg(Math.atan2(y, x)) + 360) % 360;
  return deg >= 360 ? 0 : deg;
}

/** 從 p 出發，朝方位角 bearingDeg（0＝北、90＝東）走 meters 公尺到的點（大圓上的目的地）。 */
export function offsetPoint(p, meters, bearingDeg) {
  const delta = meters / EARTH_RADIUS_M;
  const theta = toRad(bearingDeg);
  const phi1 = toRad(p.lat);
  const sinPhi2 = Math.sin(phi1) * Math.cos(delta) + Math.cos(phi1) * Math.sin(delta) * Math.cos(theta);
  const phi2 = Math.asin(Math.max(-1, Math.min(1, sinPhi2)));
  const lambda2 =
    toRad(p.lng) +
    Math.atan2(
      Math.sin(theta) * Math.sin(delta) * Math.cos(phi1),
      Math.cos(delta) - Math.sin(phi1) * sinPhi2,
    );
  return { lat: toDeg(phi2), lng: ((toDeg(lambda2) + 540) % 360) - 180 };
}

/** 顯示用距離：<1000 整數公尺；1000–9999 一位小數公里；>=10000 整數公里。 */
export function formatDistance(meters) {
  if (meters < 1000 && Math.round(meters) < 1000) {
    return `${Math.round(meters)} 公尺`;
  }
  if (meters < 10000 && Math.round(meters / 100) < 100) {
    return `${(Math.round(meters / 100) / 10).toFixed(1)} 公里`;
  }
  return `${Math.round(meters / 1000)} 公里`;
}

/** 開啟手機 Google 地圖並帶出該點標記的網址。 */
export function mapsUrl(target) {
  return `https://www.google.com/maps/search/?api=1&query=${target.lat},${target.lng}`;
}
