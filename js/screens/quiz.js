// 比對題畫面：題目＋3 張照片選項。答錯的選項變灰鎖住並顯示提示；答對才領卡、進寶物卡。
// 學生只看到「{地點名}　尋寶 N」，教師版主題在卡片才揭曉。
// 定位只在「自動進入」（走到 5 公尺內跳進來）的答題才訂閱，而且只用來判斷學生是不是確定走開了
// （js/navstate.js 的 stepLeave：略過精度差的定位、連續兩次在外面且相隔 5 秒以上）。
// 第一次在外面時排一個計時器，到時用「最後一次可信的定位」再判斷（手機站著不動、不再送定位也會回去）；
// 判斷不出結果（例如早了一毫秒）就依剩餘時間再排一次。
// 確定走開才回尋寶；位置抖動不會離開或重畫。手動（直接答題清單）進入的答題完全不訂閱定位。
// 字串一律用 textContent 放進去。
import { stepLeave, leaveRecheckDelay } from '../navstate.js';
import { buildOptions, isCorrect, imageSrc } from '../quiz.js';
import { buildHud } from '../ui/hud.js';
import { icon } from '../ui/icons.js';

const TEXT = {
  manual: '直接答題模式',
  arrived: '到了！抬頭看看四周',
  quest: '任務',
  retry: '再想想',
  back: '回尋寶',
  fallbackQuestion: '請選出符合的那一張',
  fallbackHint: '再想想，看看現場的岩石與地形',
};

const el = (tag, attrs = {}, text) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (text !== undefined) node.textContent = text;
  return node;
};

const textOr = (value, fallback) => (typeof value === 'string' && value.trim() !== '' ? value : fallback);

export function mount(root, ctx, params) {
  // 可以答任何一個還沒收的寶物；已收過、不存在或參數不對的回尋寶畫面，不領卡
  const stopId = params ? params.stopId : undefined;
  const stop = ctx.data.stops.find((s) => s.id === stopId);
  if (!stop || ctx.getProgress().collected.includes(stop.id)) {
    ctx.go('seek');
    return undefined;
  }

  const screen = el('main', { class: 'screen quiz' });
  screen.append(buildHud(ctx.data, ctx.getProgress(), stop));
  if (params.manual === true) screen.append(el('p', { class: 'muted', 'data-role': 'manual-note' }, TEXT.manual));
  else screen.append(el('div', { class: 'arrive-banner' }, TEXT.arrived));

  const quest = el('div', { class: 'quest' });
  quest.append(
    el('span', { class: 'quest-label' }, TEXT.quest),
    el('p', { class: 'question', 'data-role': 'question' }, textOr(stop.question, TEXT.fallbackQuestion)),
  );
  screen.append(quest);

  // 提示：圖示與「再想想」小標放在 hint 之外，hint 的 textContent 仍只有提示本文
  const hint = el('p', { class: 'hint', 'data-role': 'hint', role: 'status' });
  hint.hidden = true;
  const hintWrap = el('div', { class: 'hint-wrap' });
  hintWrap.hidden = true;
  const hintHead = el('div', { class: 'hint-head' });
  hintHead.append(icon('bulb'), el('span', {}, TEXT.retry));
  hintWrap.append(hintHead, hint);

  const list = el('div', { class: 'options' });
  const buttons = [];
  let locked = false; // 答對後立刻同步鎖住：連點第二下（包含已脫離畫面的舊按鈕）都不能再領卡

  buildOptions(stop).forEach((opt, i) => {
    const button = el('button', { type: 'button', class: 'option', 'data-role': 'option' });
    const img = el('img', { alt: `選項 ${i + 1}` });
    const src = imageSrc(opt.photo);
    if (src) img.setAttribute('src', src);
    const tab = el('span', { class: 'opt-tab' }, String.fromCharCode(65 + i));
    const cross = el('span', { class: 'opt-x', 'aria-hidden': 'true' });
    cross.append(icon('x'));
    button.append(img, tab, cross);
    button.addEventListener('click', () => {
      if (locked || button.disabled) return;
      if (isCorrect(stop, opt.photo)) {
        locked = true;
        for (const b of buttons) b.disabled = true;
        button.classList.add('right');
        ctx.collect(stop.id);
        ctx.go('card', { stopId: stop.id });
      } else {
        button.disabled = true;
        button.classList.add('wrong');
        hint.textContent = textOr(stop.hint, TEXT.fallbackHint);
        hint.hidden = false;
        hintWrap.hidden = false;
      }
    });
    buttons.push(button);
    list.append(button);
  });

  // 提示放在題目與選項之間：答錯時學生不必捲過三張全寬照片才看得到
  screen.append(hintWrap, list);
  const back = el('button', { type: 'button', class: 'btn secondary', 'data-role': 'back-button' }, TEXT.back);
  back.addEventListener('click', () => {
    if (!ctx.back()) ctx.go('seek'); // 沒有上一層可退時，直接回尋寶畫面
  });
  screen.append(back);
  root.append(screen);

  if (params.manual === true) return undefined;

  // 自動進入的答題：確定走開才回尋寶（回去時取代答題這一層，返回鍵不會退回這題）
  const settings = ctx.data.settings;
  let leave = { count: 0, firstMs: null };
  // 這個畫面收到的最後一次可信的定位（不是精度差的）；重新判斷時用它，精度差的定位不算數
  let lastGood = null;
  let timer = null;
  let done = false; // 已經走開（或畫面已離開）後不再理會任何定位或計時
  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };
  const arm = (delay) => {
    timer = setTimeout(() => {
      timer = null;
      check(lastGood ?? ctx.locator.lastFix());
    }, delay);
  };
  const check = (fix) => {
    if (done) return;
    if (fix && Number.isFinite(fix.accuracy) && fix.accuracy <= settings.poorAccuracyMeters) lastGood = fix;
    const now = Date.now();
    const step = stepLeave(leave, fix, stop, settings, now);
    leave = step.state;
    if (step.left && !locked) {
      done = true;
      clearTimer();
      ctx.go('seek');
      return;
    }
    if (leave.count === 0) {
      clearTimer(); // 回到寶物旁，重新計算：舊的計時器取消
    } else if (timer === null) {
      // 有在外面的樣本卻沒有計時器（剛出現第一次，或上一次重判差一點點）：依剩餘時間排一次
      const delay = leaveRecheckDelay(leave, now);
      if (delay !== null) arm(delay);
    }
  };
  const offFix = ctx.locator.onFix(check);
  return () => {
    done = true;
    offFix();
    clearTimer();
  };
}
