// 車上探險路線圖（SVG）：五個地點依序往下，已完成打勾、下一站有紅色外圈、其餘空心；
// 一顆海沫綠圓點代表現在位置。各段長度只是示意，不依實際距離縮放。
// 節點座標由節點序號算出（固定形狀的 S 形路線），圓點沿「上一個節點 → 下一站節點」那一段放。
import { icon } from './icons.js';
import { siteBadgeSrc } from './art.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const W = 300;
const X_LEFT = 76;
const X_RIGHT = 224;
const Y0 = 54; // 第一個節點的 y
const STEP = 66; // 節點之間的 y 距離（名稱折成很多行時會拉大，標籤才不會疊在一起）
const LINE_H = 20; // 每行標籤佔的高度
const START_RISE = 36; // 「起點」在第一個節點上方多少
const BADGE = 34; // 地點徽章（節點外側）的邊長
const LINE_CHARS = 8; // 地點名每行最多幾個字（很長的名稱會折成多行，不超出畫面）

const svgEl = (tag, attrs = {}, text) => {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (text !== undefined) node.textContent = text;
  return node;
};

const nodePos = (i, step) => ({ x: i % 2 === 0 ? X_LEFT : X_RIGHT, y: Y0 + i * step });

/** 兩個節點之間的 S 形曲線；控制點都在兩端點圍成的方框內，所以曲線上的點也在方框內。 */
function legPath(a, b) {
  const ym = (a.y + b.y) / 2;
  return `M${a.x} ${a.y}C${a.x} ${ym} ${b.x} ${ym} ${b.x} ${b.y}`;
}

const cubic = (p0, p1, p2, p3, t) => {
  const u = 1 - t;
  return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
};

const lines = (name) => {
  const chars = [...name];
  const out = [];
  for (let i = 0; i < chars.length; i += LINE_CHARS) out.push(chars.slice(i, i + LINE_CHARS).join(''));
  return out.length ? out : [''];
};

const STATE_TEXT = { done: '已完成', next: '下一站', todo: '尚未前往' };

/**
 * @param {{nodes:{siteId:string,name:string,state:'done'|'next'|'todo'}[], currentSiteId:string|null}} model
 * @returns {{el: SVGElement, setDot(fraction:number|null): void}}
 */
export function makeRoute(model) {
  const n = model.nodes.length;
  const maxRows = Math.max(1, ...model.nodes.map((nd) => lines(nd.name).length));
  const step = Math.max(STEP, maxRows * LINE_H + 16);
  const pos = model.nodes.map((_, i) => nodePos(i, step));
  const start = { x: pos[0] ? pos[0].x : X_LEFT, y: (pos[0] ? pos[0].y : Y0) - START_RISE };
  const height = Y0 + Math.max(0, n - 1) * step + 46;

  const label = '路線：' + model.nodes.map((nd) => (
    nd.state === 'next' ? `下一站${nd.name}` : `${nd.name}${STATE_TEXT[nd.state]}`
  )).join('，');
  const svg = svgEl('svg', { class: 'route', viewBox: `0 0 ${W} ${height}`, role: 'img', 'aria-label': label, 'data-start': `${start.x},${start.y}` });

  // 路線：到「已完成」節點為止的段落是黃銅實線，其餘是虛線
  const legs = svgEl('g', { class: 'route-legs' });
  if (n > 0) legs.append(svgEl('path', { class: model.currentSiteId === null || model.nodes[0].state === 'done' ? 'leg lit' : 'leg', d: `M${start.x} ${start.y}L${pos[0].x} ${pos[0].y}` }));
  for (let i = 1; i < n; i += 1) {
    legs.append(svgEl('path', { class: model.nodes[i].state === 'done' ? 'leg lit' : 'leg', d: legPath(pos[i - 1], pos[i]) }));
  }
  svg.append(legs);

  // 徽章的圓角：objectBoundingBox 單位的 clipPath，每張圖共用
  const defs = svgEl('defs');
  const clip = svgEl('clipPath', { id: 'route-badge-clip', clipPathUnits: 'objectBoundingBox' });
  clip.append(svgEl('rect', { width: 1, height: 1, rx: 0.24, ry: 0.24 }));
  defs.append(clip);
  svg.append(defs);

  // 節點
  model.nodes.forEach((nd, i) => {
    const { x, y } = pos[i];
    const g = svgEl('g', { class: 'route-node', 'data-site-id': nd.siteId, 'data-state': nd.state, 'data-x': x, 'data-y': y });
    if (nd.state === 'next') g.append(svgEl('circle', { class: 'ring-next', cx: x, cy: y, r: 25 }));
    g.append(svgEl('circle', { class: 'disc', cx: x, cy: y, r: 16 }));
    // 地點徽章放在節點外側（標籤的另一邊），有圖才放
    const badge = siteBadgeSrc(nd.siteId);
    if (badge) {
      const bx = x < W / 2 ? x - 25 - 9 - BADGE : x + 25 + 9;
      g.append(svgEl('image', { class: 'route-badge', href: badge, x: bx, y: y - BADGE / 2, width: BADGE, height: BADGE, 'clip-path': 'url(#route-badge-clip)', 'aria-hidden': 'true' }));
    }
    if (nd.state === 'done') {
      const tick = icon('check');
      tick.setAttribute('x', x - 11);
      tick.setAttribute('y', y - 11);
      tick.setAttribute('width', 22);
      tick.setAttribute('height', 22);
      g.append(tick);
    }
    const left = x < W / 2;
    const text = svgEl('text', { class: 'route-name', x: left ? x + 34 : x - 34, y, 'text-anchor': left ? 'start' : 'end' });
    const rows = lines(nd.name);
    rows.forEach((row, r) => {
      text.append(svgEl('tspan', { x: left ? x + 34 : x - 34, dy: r === 0 ? `${-(rows.length - 1) * 0.55 + 0.35}em` : '1.1em' }, row));
    });
    g.append(text);
    svg.append(g);
  });

  const dot = model.currentSiteId === null ? null : svgEl('circle', { class: 'route-dot', r: 9, cx: start.x, cy: start.y });
  if (dot) svg.append(dot);

  const nextIdx = model.nodes.findIndex((nd) => nd.state === 'next');

  /** 圓點放在「上一個節點 → 下一站節點」那一段上；null 視為 0（起點）；沒有下一站時不畫。 */
  function setDot(fraction) {
    if (!dot || nextIdx < 0) return;
    const f = Number.isFinite(fraction) ? Math.min(1, Math.max(0, fraction)) : 0;
    let x;
    let y;
    if (nextIdx === 0) {
      x = start.x + (pos[0].x - start.x) * f;
      y = start.y + (pos[0].y - start.y) * f;
    } else {
      const a = pos[nextIdx - 1];
      const b = pos[nextIdx];
      const ym = (a.y + b.y) / 2;
      x = cubic(a.x, a.x, b.x, b.x, f);
      y = cubic(a.y, ym, ym, b.y, f);
    }
    dot.setAttribute('cx', x.toFixed(2));
    dot.setAttribute('cy', y.toFixed(2));
  }
  setDot(null);

  return { el: svg, setDot };
}
