// 美術素材：首頁主視覺與五個地點徽章。
// 某張在 ART 裡設為 null（或地點沒有對應的圖）時退回：主視覺換成內嵌 SVG 羅盤、徽章換成帶編號的地點色圓角色塊。
// 注意：只有設成 null 才會退回；檔案真的遺失時瀏覽器會顯示破圖，所以新增或刪除美術後要跑 npm test。
// 圖片只接受 ART 內的固定路徑，不會把資料裡的字串當成圖片網址。
export const ART = Object.freeze({
  hero: 'images/art/hero-compass.jpg',
  sites: Object.freeze({
    beiguan: 'images/art/site-beiguan.jpg',
    jiebiao: 'images/art/site-jiebiao.jpg',
    laila: 'images/art/site-laila.jpg',
    maoao: 'images/art/site-maoao.jpg',
    longdong: 'images/art/site-longdong.jpg',
  }),
});

const SVG_NS = 'http://www.w3.org/2000/svg';

const FIXED_PATHS = new Set([ART.hero, ...Object.values(ART.sites)].filter((p) => typeof p === 'string'));
/** 只回傳 ART 內的固定路徑；其他一律 null。 */
const artSrc = (path) => (typeof path === 'string' && FIXED_PATHS.has(path) ? path : null);

const svgEl = (tag, attrs = {}) => {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
};

/** 備援用的內嵌 SVG 羅盤（沒有美術時用）。 */
function fallbackCompass() {
  const svg = svgEl('svg', { class: 'hero-art hero-svg', viewBox: '0 0 160 160', 'aria-hidden': 'true', focusable: 'false' });
  svg.append(
    svgEl('circle', { cx: 80, cy: 80, r: 70, fill: '#0a1d23', stroke: '#e3a92f', 'stroke-width': 8 }),
    svgEl('path', { d: 'M80 22v12M80 126v12M22 80h12M126 80h12', stroke: '#f4e8c8', 'stroke-width': 4, 'stroke-linecap': 'round' }),
    svgEl('path', { d: 'M80 30L96 80L80 72L64 80Z', fill: '#e8603a', stroke: '#f4e8c8', 'stroke-width': 3, 'stroke-linejoin': 'round', transform: 'rotate(38 80 80)' }),
    svgEl('circle', { cx: 80, cy: 80, r: 7, fill: '#e3a92f', stroke: '#fff', 'stroke-width': 3 }),
  );
  return svg;
}

/** 首頁主視覺：<div class="hero"> 裡放圖（裝飾用，alt 為空）；沒有美術時放 SVG 羅盤。 */
export function heroCompass() {
  const box = document.createElement('div');
  box.className = 'hero';
  const src = artSrc(ART.hero);
  if (src) {
    const img = document.createElement('img');
    img.className = 'hero-art';
    img.setAttribute('src', src);
    img.setAttribute('alt', '');
    img.setAttribute('width', '640');
    img.setAttribute('height', '640');
    box.append(img);
  } else {
    box.append(fallbackCompass());
  }
  return box;
}

/**
 * 地點徽章。order 是該地點在 data.sites 的序號（從 1 起）；沒有美術時用它當色塊上的編號。
 * 沒有美術、也沒有序號時回 null（呼叫的人不放徽章）。
 */
export function siteBadge(siteId, order) {
  const src = Object.hasOwn(ART.sites, siteId) ? artSrc(ART.sites[siteId]) : null;
  if (src) {
    const img = document.createElement('img');
    img.className = 'badge';
    img.setAttribute('src', src);
    img.setAttribute('alt', '');
    img.setAttribute('width', '256');
    img.setAttribute('height', '256');
    return img;
  }
  if (!Number.isInteger(order)) return null;
  const chip = document.createElement('span');
  chip.className = 'badge-chip';
  chip.setAttribute('aria-hidden', 'true');
  chip.textContent = String(order);
  return chip;
}

/** 地點徽章的圖檔路徑（只回 ART 內的固定路徑）；沒有圖回 null。路線圖用。 */
export function siteBadgeSrc(siteId) {
  return Object.hasOwn(ART.sites, siteId) ? artSrc(ART.sites[siteId]) : null;
}
