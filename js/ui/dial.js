// 羅盤盤面（SVG）：外圈刻度與北東南西隨手機朝向轉動，紅色箭頭指向目標。
// 沒有朝向資料時盤面變暗、不畫北東南西與箭頭（避免假的方向）。
// 角度各自用 unwrapAngle 累積，走最短路徑：朝向跨過 0／360 度時不會倒轉整圈。
import { unwrapAngle } from '../navstate.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

const svgEl = (tag, attrs = {}, text) => {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (text !== undefined) node.textContent = text;
  return node;
};

const LABELS = [
  { x: 150, y: 68, text: '北', cls: 'north' },
  { x: 236, y: 158, text: '東', cls: '' },
  { x: 150, y: 246, text: '南', cls: '' },
  { x: 64, y: 158, text: '西', cls: '' },
];

function buildTicks() {
  const g = svgEl('g', { class: 'ticks' });
  for (let i = 0; i < 12; i += 1) {
    g.append(svgEl('path', {
      d: 'M150 24v14',
      class: i % 3 === 0 ? 'tick major' : 'tick',
      transform: `rotate(${i * 30} 150 150)`,
    }));
  }
  return g;
}

function fillNeedle(needle) {
  needle.append(
    svgEl('path', { class: 'needle-head', d: 'M150 38 L170 150 L150 138 L130 150 Z' }),
    svgEl('path', { class: 'needle-tail', d: 'M150 262 L162 160 L150 168 L138 160 Z' }),
  );
}

const rot = (deg) => `rotate(${Math.round(deg)}deg)`;

/**
 * @returns {{el: HTMLElement, set(angles: {ring:number, needle:number}|null): void}}
 */
export function makeDial() {
  const wrap = document.createElement('div');
  wrap.className = 'dial dim';
  wrap.setAttribute('data-role', 'arrow');
  wrap.setAttribute('role', 'img');
  wrap.setAttribute('aria-label', '目標方向');
  wrap.setAttribute('aria-hidden', 'true'); // 沒有方向資料時只是裝飾，改由「邊走邊看距離」的文字說明

  const svg = svgEl('svg', { viewBox: '0 0 300 300', 'aria-hidden': 'true', focusable: 'false' });
  const ring = svgEl('g', { class: 'ring' });
  ring.append(buildTicks());
  const needle = svgEl('g', { class: 'needle' });
  // 北東南西自己一層、畫在指針之上（指針經過字時字不會被蓋住）；轉動角度與外圈相同
  const labels = svgEl('g', { class: 'labels' });
  svg.append(
    svgEl('circle', { class: 'face', cx: 150, cy: 150, r: 144 }),
    svgEl('circle', { class: 'face-inner', cx: 150, cy: 150, r: 128 }),
    ring,
    needle,
    labels,
    svgEl('circle', { class: 'hub', cx: 150, cy: 150, r: 13 }),
  );
  wrap.append(svg);

  let ringAngle = null;
  let needleAngle = null;

  // 朝向第一次出現、或失效後回來時，盤面直接到位：不然 CSS 過渡會從 0 度掃到目標角
  const jump = () => {
    wrap.classList.add('instant');
    requestAnimationFrame(() => requestAnimationFrame(() => wrap.classList.remove('instant')));
  };

  return {
    el: wrap,
    set(angles) {
      if (!angles || !Number.isFinite(angles.ring) || !Number.isFinite(angles.needle)) {
        jump();
        wrap.classList.add('dim');
        wrap.setAttribute('aria-hidden', 'true');
        labels.replaceChildren();
        needle.replaceChildren();
        for (const g of [ring, needle, labels]) g.removeAttribute('style');
        ringAngle = null; // 之後朝向回來時是全新的盤面，從目標角重新開始，不從舊角度掃過去
        needleAngle = null;
        return;
      }
      if (ringAngle === null) jump();
      if (labels.childNodes.length === 0) {
        for (const l of LABELS) labels.append(svgEl('text', { x: l.x, y: l.y, class: `label ${l.cls}`.trim(), 'text-anchor': 'middle' }, l.text));
      }
      if (needle.childNodes.length === 0) fillNeedle(needle);
      wrap.classList.remove('dim');
      wrap.removeAttribute('aria-hidden');
      ringAngle = unwrapAngle(ringAngle, angles.ring);
      needleAngle = unwrapAngle(needleAngle, angles.needle);
      ring.setAttribute('style', `transform: ${rot(ringAngle)}`);
      // --ring-deg 讓四個字反向轉回來：外圈轉動時字仍是正的，容易讀
      labels.setAttribute('style', `transform: ${rot(ringAngle)}; --ring-deg: ${Math.round(ringAngle)}deg`);
      needle.setAttribute('style', `transform: ${rot(needleAngle)}`);
    },
  };
}
