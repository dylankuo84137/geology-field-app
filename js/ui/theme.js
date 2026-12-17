// 五個地點的代表色（與 css/app.css 的 --site-* 同值）。顏色之外畫面一律另有文字或編號。
const SITE_COLORS = Object.freeze({
  beiguan: '#e3a92f',
  jiebiao: '#e8603a',
  laila: '#5fd6b3',
  maoao: '#8fb8ff',
  longdong: '#d9a3ff',
});

const FALLBACK = '#e3a92f'; // 黃銅

/** 地點色；未知的 id 回黃銅。 */
export function siteColor(siteId) {
  return typeof siteId === 'string' && Object.hasOwn(SITE_COLORS, siteId) ? SITE_COLORS[siteId] : FALLBACK;
}
