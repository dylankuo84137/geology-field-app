// 故事畫面：顯示 storyUpTo 的段落（空段落已在 storyUpTo 略過）；集滿時最上面加一句收齊的話，下面可重播破關動畫。
// params：{from?: 'seek'|'backpack'}，決定返回哪裡（預設 seek）。字串一律用 textContent 放進去。
import { storyUpTo } from '../story.js';
import { isComplete } from '../progress.js';

const TEXT = {
  title: '故事',
  complete: (n) => `${n} 張寶物卡都收齊了`,
  empty: '故事還沒有內容',
  backToSeek: '繼續尋寶',
  backToBackpack: '回背包',
  replayFinale: '再看一次破關動畫',
};

const el = (tag, attrs = {}, text) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (text !== undefined) node.textContent = text;
  return node;
};

const hasText = (v) => typeof v === 'string' && v.trim() !== '';

export function mount(root, ctx, params) {
  const from = params && params.from === 'backpack' ? 'backpack' : 'seek';
  const progress = ctx.getProgress();
  const complete = isComplete(progress, ctx.data.stops);

  const screen = el('main', { class: 'screen story' });
  screen.append(el('h1', {}, TEXT.title));
  if (complete) screen.append(el('p', { class: 'complete-note', 'data-role': 'complete-note' }, TEXT.complete(ctx.data.stops.length)));

  // 目前目標所在的站也要有章節（車上讀故事時先看到下一站）；找不到（含全部收齊）就是 null
  const targetId = ctx.getTargetId();
  const targetStop = ctx.data.stops.find((s) => s.id === targetId) || null;
  const items = storyUpTo(progress, ctx.data, targetStop).filter((it) => hasText(it.text));
  if (items.length === 0) {
    screen.append(el('p', { class: 'muted', 'data-role': 'story-empty' }, TEXT.empty));
  }
  for (const item of items) {
    const section = el('section', { class: 'story-item', 'data-role': 'story-item' });
    if (hasText(item.title)) section.append(el('h2', {}, item.title));
    section.append(el('p', {}, item.text));
    screen.append(section);
  }

  // 集滿後尋寶畫面只會再轉回故事，所以只留「回背包」與重播破關動畫
  if (complete) {
    const button = el('button', { type: 'button', class: 'btn', 'data-role': 'backpack-button' }, TEXT.backToBackpack);
    button.addEventListener('click', () => ctx.go('backpack', { from: 'story' }));
    const replay = el('button', { type: 'button', class: 'btn secondary', 'data-role': 'replay-finale-button' }, TEXT.replayFinale);
    replay.addEventListener('click', () => ctx.go('finale', { replay: true }));
    screen.append(button, replay);
  } else {
    const label = from === 'backpack' ? TEXT.backToBackpack : TEXT.backToSeek;
    const button = el('button', { type: 'button', class: 'btn', 'data-role': 'back-button' }, label);
    button.addEventListener('click', () => {
      if (!ctx.go(from)) ctx.go('seek');
    });
    screen.append(button);
  }

  root.append(screen);
  return undefined;
}
