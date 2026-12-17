// 寶物卡畫面：現場照片、教師版主題（這裡才揭曉）、一句話說明、故事片段。
// params：{stopId, review?}。review 為 true 時是背包翻看：按鈕回背包，不碰進度。
// 沒領過的卡不揭曉（回尋寶畫面）。字串一律用 textContent 放進去。
import { imageSrc } from '../quiz.js';
import { buildStrata } from '../ui/hud.js';
import { isSiteComplete } from '../gamemodel.js';

const TEXT = {
  collect: '收進背包',
  back: '回背包',
  reveal: '獲得寶物！',
};

// 答對後卡片剛出現的這段時間忽略「收進背包」：連點正確選項的第二下可能落在這顆按鈕上，會跳過主題揭曉
const COLLECT_GUARD_MS = 500;

const el = (tag, attrs = {}, text) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (text !== undefined) node.textContent = text;
  return node;
};

const hasText = (v) => typeof v === 'string' && v.trim() !== '';

export function mount(root, ctx, params) {
  const review = Boolean(params) && params.review === true;
  const stop = ctx.data.stops.find((s) => s.id === (params && params.stopId));
  if (!stop || !ctx.getProgress().collected.includes(stop.id)) {
    // 沒領過或不存在：不揭曉主題。回顧模式優先回背包（若還沒有背包畫面就回尋寶畫面）
    if (!(review && ctx.go('backpack'))) ctx.go('seek');
    return undefined;
  }

  const site = ctx.data.sites.find((s) => s.id === stop.siteId);
  const siteName = site ? site.name : '';

  const screen = el('main', { class: 'screen card' });
  // 「獲得寶物！」只在剛答對時出現；從背包回顧的卡片沒有
  if (!review) screen.append(el('p', { class: 'reveal-title' }, TEXT.reveal));

  // 進場動畫只在「剛獲得」的那一刻；從背包回顧不播
  const frame = el('article', { class: review ? 'card-frame' : 'card-frame card-enter' });
  const head = el('div', { class: 'card-head' });
  head.append(
    el('p', { class: 'muted card-title', 'data-role': 'card-title' }, `${siteName}　${stop.studentName}`),
    el('p', { class: 'card-count' }, `已收 ${ctx.getProgress().collected.length} / ${ctx.data.stops.length}`),
  );
  frame.append(head, el('h1', { 'data-role': 'card-topic' }, stop.topic));

  const src = imageSrc(stop.photo);
  if (src) {
    const img = el('img', { class: 'card-photo', 'data-role': 'card-photo', alt: stop.topic, src });
    frame.append(img);
  }
  if (hasText(stop.cardText)) frame.append(el('p', { class: 'card-text', 'data-role': 'card-text' }, stop.cardText));
  const layers = buildStrata(ctx.data, ctx.getProgress());
  layers.classList.add('card-layers');
  layers.setAttribute('aria-hidden', 'true');
  frame.append(layers);
  if (hasText(stop.storyFragment)) {
    frame.append(el('p', { class: 'story-fragment', 'data-role': 'story-fragment' }, stop.storyFragment));
  }
  // 這一站收齊了（剛收齊或背包回顧都一樣）：故事片段下方加上該站的收齊句
  if (site && hasText(site.completeText) && isSiteComplete(ctx.data, ctx.getProgress(), site.id)) {
    frame.append(el('p', { class: 'story-fragment complete-text', 'data-role': 'complete-text' }, site.completeText));
  }
  screen.append(frame);

  let done = false;
  const mountedAt = performance.now();
  const button = el('button', { type: 'button', class: review ? 'btn' : 'btn main', 'data-role': 'collect-button' },
    review ? TEXT.back : TEXT.collect);
  button.addEventListener('click', () => {
    if (done) return;
    if (!review && performance.now() - mountedAt < COLLECT_GUARD_MS) return; // 回顧模式不需要
    done = true;
    if (review) {
      if (!ctx.go('backpack')) ctx.go('seek'); // 背包畫面不可用時不要卡在這裡
    } else {
      // 一律回尋寶畫面：全部領完時尋寶畫面會自己取代成故事結尾，返回鍵一次就回到出發前檢查
      ctx.go('seek');
    }
  });
  screen.append(button);
  root.append(screen);
  return undefined;
}
