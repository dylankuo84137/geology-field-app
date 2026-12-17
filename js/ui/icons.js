// 內嵌 SVG 圖示（無表情符號、無圖示字型）。全部是裝飾：aria-hidden，顏色跟著文字色。
const SVG_NS = 'http://www.w3.org/2000/svg';

// 路徑資料與 docs/mockups/game-ui/index.html 的 <symbol> 相同。
const ICONS = {
  pin: { w: 2.2, join: true, nodes: [
    ['path', { d: 'M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z' }],
    ['circle', { cx: 12, cy: 9.5, r: 2.5 }],
  ] },
  bag: { w: 2.2, join: true, nodes: [
    ['path', { d: 'M8 7V5.5A2.5 2.5 0 0 1 10.5 3h3A2.5 2.5 0 0 1 16 5.5V7' }],
    ['rect', { x: 4, y: 7, width: 16, height: 14, rx: 3 }],
    ['path', { d: 'M9 13h6' }],
  ] },
  book: { w: 2.2, join: true, nodes: [
    ['path', { d: 'M4 5.5C6.5 4.5 9.5 4.5 12 6c2.5-1.5 5.5-1.5 8-.5V19c-2.5-1-5.5-1-8 .5-2.5-1.5-5.5-1.5-8-.5z' }],
    ['path', { d: 'M12 6v13.5' }],
  ] },
  aim: { w: 2.2, join: false, nodes: [
    ['circle', { cx: 12, cy: 12, r: 7 }],
    ['circle', { cx: 12, cy: 12, r: 1.5 }],
    ['path', { d: 'M12 2v3M12 19v3M2 12h3M19 12h3' }],
  ] },
  lock: { w: 2.4, join: true, nodes: [
    ['rect', { x: 5, y: 11, width: 14, height: 10, rx: 3 }],
    ['path', { d: 'M8 11V8a4 4 0 0 1 8 0v3' }],
  ] },
  check: { w: 3, join: true, nodes: [['path', { d: 'M4 12.5l5 5L20 6.5' }]] },
  x: { w: 3.2, join: false, nodes: [['path', { d: 'M5 5l14 14M19 5L5 19' }]] },
  bulb: { w: 2.2, join: true, nodes: [
    ['path', { d: 'M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.7.6 1 1.3 1 2.1h5c0-.8.3-1.5 1-2.1A6 6 0 0 0 12 3z' }],
  ] },
  back: { w: 2.6, join: true, nodes: [['path', { d: 'M14 5l-7 7 7 7' }]] },
};

/** 圖示 SVG；未知名稱回空的 <svg>。 */
export function icon(name) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('class', 'icon');
  const def = Object.hasOwn(ICONS, name) ? ICONS[name] : null;
  if (!def) return svg;
  svg.setAttribute('stroke-width', String(def.w));
  svg.setAttribute('stroke-linecap', 'round');
  if (def.join) svg.setAttribute('stroke-linejoin', 'round');
  for (const [tag, attrs] of def.nodes) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    svg.append(node);
  }
  return svg;
}
