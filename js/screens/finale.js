// 破關畫面：收齊全部寶物後播一次（約 5 秒）。呼應終章「指針慢慢停下來，穩穩指向北方」：
// 羅盤指針快速轉幾圈、慢慢停在正北，岩層色帶依路線順序一段一段亮起，再出現標題、數量與「讀終章」。
// 動畫全在 css/screens.css；點畫面（按鈕以外）加 .skip 直接到最後的靜止畫面，減少動態效果時一開始就是靜止畫面。
// params：{replay?: true}。首次播放時「讀終章」取代自己這一層（返回鍵不會退回破關畫面）；重播時退回原本的故事畫面。
// 字串一律用 textContent 放進去。
import { makeDial } from '../ui/dial.js';
import { buildStrata } from '../ui/hud.js';

const TEXT = {
  title: '羅盤校準完成',
  count: (n) => `${n} 項寶物全部收齊`,
  toStory: '讀終章',
};

const el = (tag, attrs = {}, text) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (text !== undefined) node.textContent = text;
  return node;
};

export function mount(root, ctx, params) {
  const replay = Boolean(params && params.replay === true);
  const screen = el('main', { class: 'screen finale', 'data-role': 'finale' });

  // 盤面：北在上、指針最後停在 0 度（正北）；轉動的過程由 CSS 動畫負責
  const dial = makeDial();
  dial.set({ ring: 0, needle: 0 });
  dial.el.setAttribute('data-role', 'finale-dial');
  dial.el.setAttribute('aria-hidden', 'true'); // 裝飾：意思由下面的標題說

  // 色帶全亮；--i 是第幾站，CSS 依它決定每一段亮起的時間
  const strata = buildStrata(ctx.data, ctx.getProgress());
  strata.setAttribute('aria-hidden', 'true');
  strata.querySelectorAll('.strata-seg').forEach((seg, i) => seg.style.setProperty('--i', String(i)));

  const button = el('button', { type: 'button', class: 'btn main', 'data-role': 'finale-story-button' }, TEXT.toStory);
  button.addEventListener('click', () => {
    const shown = replay ? ctx.go('story') : ctx.go('story', {}, { replace: true });
    if (!shown) ctx.go('seek', {}, { replace: true }); // 故事畫面不可用時不要卡在這裡
  });

  screen.append(
    dial.el,
    strata,
    el('h1', { class: 'finale-title', 'data-role': 'finale-title' }, TEXT.title),
    el('p', { class: 'finale-count', 'data-role': 'finale-count' }, TEXT.count(ctx.data.stops.length)),
    button,
  );

  // 點畫面任何地方（按鈕以外）：所有動畫直接到終點
  const skip = (event) => {
    if (!button.contains(event.target)) screen.classList.add('skip');
  };
  screen.addEventListener('click', skip);
  root.append(screen);
  return () => screen.removeEventListener('click', skip);
}
