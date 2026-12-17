// 頂端儀表：地點名、尋寶 N、已收集數與岩層色帶。尋寶、答題畫面共用。
// h1[data-role=stop-title] 的 textContent 維持「{地點名}　{尋寶 N}」（測試與讀屏軟體都讀它），
// 外觀由兩個 <span> 與 CSS 拆成兩行。字串一律用 textContent。
import { strataModel } from '../gamemodel.js';
import { siteColor } from './theme.js';

const el = (tag, attrs = {}, text) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (text !== undefined) node.textContent = text;
  return node;
};

/** 岩層色帶（只有格子，沒有無障礙標記；呼叫的人決定它是圖說還是裝飾）。 */
export function buildStrata(data, progress) {
  const strata = el('div', { class: 'strata' });
  for (const seg of strataModel(data, progress)) {
    const box = el('div', { class: 'strata-seg', 'data-site-id': seg.siteId });
    box.style.setProperty('--c', siteColor(seg.siteId));
    box.style.setProperty('--n', String(seg.total));
    for (let i = 0; i < seg.total; i += 1) box.append(el('span', { class: i < seg.collected ? 'cell on' : 'cell' }));
    strata.append(box);
  }
  return strata;
}

/**
 * @param data    data/stops.json 解析後的物件
 * @param progress 目前進度
 * @param stop    目前定點；全部領完時為 null（標題留空、色帶全亮）
 * @returns {HTMLElement} <header class="hud">
 */
export function buildHud(data, progress, stop) {
  const total = data.stops.length;
  const got = progress.collected.length;

  const title = el('h1', { 'data-role': 'stop-title' });
  if (stop) {
    const site = data.sites.find((s) => s.id === stop.siteId);
    title.append(
      el('span', { class: 'hud-site' }, site ? site.name : ''),
      document.createTextNode('　'),
      el('span', { class: 'hud-stop' }, stop.studentName),
    );
  }

  const strata = buildStrata(data, progress);
  strata.setAttribute('data-role', 'strata');
  strata.setAttribute('role', 'img');
  strata.setAttribute('aria-label', `已收集 ${got} / ${total}`);

  const top = el('div', { class: 'hud-top' });
  top.append(title, el('div', { class: 'hud-count', 'data-role': 'hud-count' }, `${got} / ${total}`));
  const hud = el('header', { class: 'hud' });
  hud.append(top, strata);
  return hud;
}
