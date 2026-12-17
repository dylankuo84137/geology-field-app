// 直接答題清單：「GPS 卡住了？直接答題」先到這裡，列出還沒收的寶物讓學生自己選。
// 依站分組（站名當小標），目前目標所在的站排最前面，其餘照 data.sites 順序；沒有目標就全部照 data.sites 順序。
// 每項只顯示「尋寶 N」與題目開頭，不顯示教師版主題（主題到寶物卡才揭曉）。選了才進答題（手動模式）。
// 寶物都收完時直接回尋寶畫面。字串一律用 textContent 放進去。
import { remainingStops } from '../target.js';

const TEXT = {
  title: '直接答題',
  note: '選一個要答的寶物',
  back: '回尋寶',
  ellipsis: '…',
};

const SNIPPET_CHARS = 18;

const el = (tag, attrs = {}, text) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (text !== undefined) node.textContent = text;
  return node;
};

/** 題目開頭：前 18 個字（以字元計），超過加「…」；沒有題目就回空字串。 */
function snippetOf(question) {
  if (typeof question !== 'string') return '';
  const chars = Array.from(question.trim());
  if (chars.length <= SNIPPET_CHARS) return chars.join('');
  return chars.slice(0, SNIPPET_CHARS).join('') + TEXT.ellipsis;
}

export function mount(root, ctx) {
  const left = remainingStops(ctx.data, ctx.getProgress());
  if (left.length === 0) {
    ctx.go('seek');
    return undefined;
  }

  // 目前目標所在的站排第一；目標是空的或已收過就沒有「第一站」
  const targetId = ctx.getTargetId();
  const target = left.find((s) => s.id === targetId);
  const sites = ctx.data.sites.filter((site) => left.some((s) => s.siteId === site.id));
  if (target) {
    const first = sites.findIndex((site) => site.id === target.siteId);
    if (first > 0) sites.unshift(...sites.splice(first, 1));
  }

  const screen = el('main', { class: 'screen pick' });
  screen.append(el('h1', {}, TEXT.title), el('p', { class: 'muted', 'data-role': 'pick-note' }, TEXT.note));

  for (const site of sites) {
    const group = el('section', { class: 'panel pick-group', 'data-site-id': site.id });
    group.append(el('h2', {}, site.name));
    for (const stop of left.filter((s) => s.siteId === site.id)) {
      const button = el('button', {
        type: 'button',
        class: 'btn secondary pick-item',
        'data-role': 'pick-item',
        'data-stop-id': String(stop.id),
      });
      button.append(el('span', { class: 'pick-name' }, stop.studentName));
      const snippet = snippetOf(stop.question);
      if (snippet) button.append(el('span', { class: 'pick-question' }, snippet));
      button.addEventListener('click', () => ctx.go('quiz', { stopId: stop.id, manual: true }));
      group.append(button);
    }
    screen.append(group);
  }

  const back = el('button', { type: 'button', class: 'btn secondary', 'data-role': 'back-button' }, TEXT.back);
  back.addEventListener('click', () => {
    if (!ctx.back()) ctx.go('seek'); // 沒有上一層可退時，直接回尋寶畫面
  });
  screen.append(back);
  root.append(screen);
  return undefined;
}
