// 背包畫面：20 格依地點分組。已得的顯示縮圖與教師版主題，點開看卡片（回顧模式）；
// 未得的只顯示鎖頭與號碼，不放照片、不透露主題。底部固定「繼續尋寶」「讀故事」；「重新開始」需 3 秒內連按兩次。
// 字串一律用 textContent 放進去。
import { imageSrc } from '../quiz.js';
import { isComplete } from '../progress.js';
import { buildStrata } from '../ui/hud.js';
import { icon } from '../ui/icons.js';
import { siteColor } from '../ui/theme.js';
import { siteBadge } from '../ui/art.js';

export const RESET_CONFIRM_MS = 3000;

const TEXT = {
  title: '背包',
  back: '繼續尋寶',
  story: '讀故事',
  reset: '重新開始',
  resetConfirm: '再按一次確認',
  resetNote: '重新開始會清掉這支手機上的所有進度。',
  unknown: '？',
  unknownLabel: '尚未取得',
};

const el = (tag, attrs = {}, text) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (text !== undefined) node.textContent = text;
  return node;
};

export function mount(root, ctx) {
  const progress = ctx.getProgress();
  const total = ctx.data.stops.length;
  const complete = isComplete(progress, ctx.data.stops);

  const screen = el('main', { class: 'screen backpack' });
  screen.append(el('h1', {}, TEXT.title));
  screen.append(el('p', { class: 'muted', 'data-role': 'count' }, `已收集 ${progress.collected.length} / ${total}`));
  const strata = buildStrata(ctx.data, progress);
  strata.setAttribute('aria-hidden', 'true'); // 數字已在上面與各組標題，色帶只是裝飾
  screen.append(strata);

  const slotFor = (stop) => {
    if (progress.collected.includes(stop.id)) {
      const slot = el('button', {
        type: 'button', class: 'slot got', 'data-role': 'slot', 'data-state': 'collected', 'data-stop-id': String(stop.id),
      });
      const src = imageSrc(stop.photo);
      if (src) slot.append(el('img', { class: 'slot-photo', src, alt: '' }));
      slot.append(el('span', { class: 'slot-num' }, String(stop.id)));
      slot.append(el('span', { class: 'slot-topic' }, stop.topic));
      slot.addEventListener('click', () => ctx.go('card', { stopId: stop.id, review: true }));
      return slot;
    }
    // role=img：讀屏軟體才會讀 aria-label（「7 尚未取得」）；裡面的鎖頭與「？」只是外觀
    const slot = el('div', {
      class: 'slot empty', 'data-role': 'slot', 'data-state': 'empty', role: 'img', 'aria-label': `${stop.id} ${TEXT.unknownLabel}`,
    });
    const lock = el('span', { class: 'slot-unknown', 'aria-hidden': 'true' });
    lock.append(icon('lock'), el('span', { class: 'sr-only' }, TEXT.unknown)); // 「？」留著是為了文字契約（既有測試讀得到）
    slot.append(el('span', { class: 'slot-num' }, String(stop.id)), lock);
    return slot;
  };

  // 依 data.sites 順序分組；格子仍然都在 [data-role=slots] 裡
  const groups = el('div', { class: 'slot-groups', 'data-role': 'slots' });
  for (const [siteIndex, site] of ctx.data.sites.entries()) {
    const stops = ctx.data.stops.filter((st) => st.siteId === site.id);
    if (stops.length === 0) continue;
    const got = stops.filter((st) => progress.collected.includes(st.id)).length;
    const group = el('section', { class: 'slot-group', 'data-site-id': site.id });
    group.style.setProperty('--c', siteColor(site.id));
    const head = el('div', { class: 'group-head' });
    const badge = siteBadge(site.id, siteIndex + 1);
    if (badge) head.append(badge);
    head.append(el('h3', {}, site.name), el('span', { class: 'group-count' }, `${got} / ${stops.length}`));
    const grid = el('div', { class: 'slot-grid' });
    for (const stop of stops) grid.append(slotFor(stop));
    group.append(head, grid);
    groups.append(group);
  }
  screen.append(groups);

  // 重新開始：第一次按只換標籤，3 秒內再按一次才真的重置
  screen.append(el('p', { class: 'muted reset-note' }, TEXT.resetNote));
  const reset = el('button', { type: 'button', class: 'btn danger', 'data-role': 'reset-button' }, TEXT.reset);
  let timer = null;
  reset.addEventListener('click', () => {
    if (timer === null) {
      reset.textContent = TEXT.resetConfirm;
      timer = setTimeout(() => {
        timer = null;
        reset.textContent = TEXT.reset;
      }, RESET_CONFIRM_MS);
      return;
    }
    clearTimeout(timer);
    timer = null;
    ctx.reset();
    ctx.go('seek');
  });
  screen.append(reset);

  // 底部固定操作列：「繼續尋寶」（集滿後不再提供，因為尋寶畫面只會轉去故事）與「讀故事」
  const bar = el('div', { class: 'pack-bar' });
  if (!complete) {
    const back = el('button', { type: 'button', class: 'btn', 'data-role': 'back-button' }, TEXT.back);
    back.addEventListener('click', () => ctx.go('seek'));
    bar.append(back);
  }
  const story = el('button', { type: 'button', class: complete ? 'btn' : 'btn secondary', 'data-role': 'story-button' }, TEXT.story);
  story.addEventListener('click', () => ctx.go('story', { from: 'backpack' }));
  bar.append(story);
  screen.append(bar);

  root.append(screen);
  return () => {
    clearTimeout(timer);
    timer = null;
  };
}
