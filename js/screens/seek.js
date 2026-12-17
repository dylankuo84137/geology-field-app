// 尋寶畫面：依導航狀態（no-fix／travel／approach／near／arrived）顯示距離、箭頭與按鈕。
// 目標寶物每次定位都重挑（js/target.js：最近的還沒收的寶物、黏著、車上前往下一站）。
// 只顯示「{地點名}　尋寶 N」，不顯示教師版主題。字串一律用 textContent 放進去。
import { computeNavState, dialAngles, unwrapAngle } from '../navstate.js';
import { formatDistance, mapsUrl, haversineMeters } from '../geo.js';
import { pickTarget } from '../target.js';
import { routeModel, legFraction } from '../gamemodel.js';
import { makeRoute } from '../ui/route.js';
import { buildHud } from '../ui/hud.js';
import { makeDial } from '../ui/dial.js';

const TEXT = {
  searching: '定位中…請走到開闊處',
  stuck: '還是找不到位置。請走到開闊處，或按下面的按鈕直接答題。',
  denied:
    '手機沒有允許這個網頁使用定位，所以看不到你在哪裡。請到手機的設定允許這個網頁使用定位，再重新開啟頁面；或直接按下面的按鈕答題。',
  noCompassHint: '邊走邊看距離變小還是變大',
  near: '很近了，抬頭看看四周',
  approachChip: '往箭頭方向走',
  travelLabel: '前往下一站',
  poorAccuracy: "定位不準，請走到開闊處，或按『直接答題』",
  manual: 'GPS 卡住了？直接答題',
  maps: '在 Google 地圖看位置',
  compass: '開啟方向箭頭',
  story: '讀故事',
  backpack: '打開背包',
  arrived: '到了！',
  allDone: (n) => `${n} 個寶物都收齊了。`,
  back: '回上一步',
};

const el = (tag, attrs = {}, text) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (text !== undefined) node.textContent = text;
  return node;
};

/**
 * 這次定位要不要重畫畫面。
 * 第一次與「模式改變」一律重畫；車上模式裡模式沒變時，每 travelUpdateSeconds 秒才重畫一次；
 * 走近、靠近、到達等其他模式每次定位都更新。（定位本身一直持續，這裡只管畫面。）
 */
export function shouldRedraw(prevKind, nextKind, lastDrawMs, nowMs, travelUpdateSeconds) {
  if (prevKind == null || lastDrawMs == null) return true;
  if (prevKind !== nextKind) return true;
  if (nextKind === 'travel') return nowMs - lastDrawMs >= travelUpdateSeconds * 1000;
  return true;
}

// unwrapAngle 的實作在 navstate.js（盤面與這裡共用）；這裡照舊匯出，既有的引用與測試不變。
export { unwrapAngle };

const ARROW_MIN_INTERVAL_MS = 100; // 箭頭最多約每秒更新 10 次
const ARROW_BIG_CHANGE_DEG = 30;

/** 箭頭這次要不要寫進 DOM：第一次、滿 100 ms、或變化很大（>= 30 度）就寫。 */
export function shouldUpdateArrow(lastMs, nowMs, deltaDeg,
  minIntervalMs = ARROW_MIN_INTERVAL_MS, bigChangeDeg = ARROW_BIG_CHANGE_DEG) {
  if (lastMs == null) return true;
  if (nowMs - lastMs >= minIntervalMs) return true;
  return Math.abs(deltaDeg) >= bigChangeDeg;
}

export function mount(root, ctx, params) {
  const screen = el('main', { class: 'screen seek' });
  root.append(screen);

  const { locator, compass } = ctx;
  const settings = ctx.data.settings;
  // 目標：沿用上一次的目標（從背包、故事回來不會重新跳），再依最後一次定位挑
  let stop = pickTarget(ctx.data, ctx.getProgress(), locator.lastFix(), ctx.getTargetId(), settings);
  if (!stop) {
    // 全部領完：剛收齊的那一次先播破關動畫，其餘由故事畫面接手（結尾）
    screen.append(el('p', { class: 'status ok' }, TEXT.allDone(ctx.data.stops.length)));
    // 取代尋寶這一層：返回鍵不在尋寶與故事（或破關畫面）之間繞圈
    ctx.go(ctx.takeFinalePending() ? 'finale' : 'story', {}, { replace: true });
    return undefined;
  }
  ctx.setTargetId(stop.id);
  const siteNameOf = (s) => ctx.data.sites.find((x) => x.id === s.siteId)?.name ?? '';

  // 頂端儀表：目標換了就整個換掉（retarget）
  let hud = buildHud(ctx.data, ctx.getProgress(), stop);
  screen.append(hud);
  let hudLabel = null; // 車上模式才有的「前往下一站」小標（在 h1 之外，h1 的 textContent 不變）
  const body = el('div', { 'data-role': 'seek-body' });
  screen.append(body);
  // 返回鈕放在最後面，各模式切換時不重建；沒有上一層可退時不顯示
  const backButton = el('button', { type: 'button', class: 'btn secondary', 'data-role': 'back-button' }, TEXT.back);
  backButton.hidden = !ctx.canGoBack();
  backButton.addEventListener('click', () => ctx.back());
  screen.append(backButton);

  let nav = computeNavState(locator.lastFix(), stop, settings);
  let error = locator.lastError();
  let heading = compass.lastHeading();
  let drawnKind = null;
  let lastDrawMs = null;
  let timer = null;
  let arrivedHandled = false;
  let disposed = false;
  let refs = {};

  // ---- 各模式的畫面骨架（只在模式改變或目標站改變時重建；同模式同目標只改文字，避免點擊中途按鈕被換掉）----
  const mapsLink = () =>
    el('a', { class: 'btn secondary', 'data-role': 'maps-link', href: mapsUrl(stop), target: '_blank', rel: 'noopener', referrerpolicy: 'no-referrer' },
      TEXT.maps);

  const manualButton = () => {
    const b = el('button', { type: 'button', class: 'btn manual', 'data-role': 'manual-button' }, TEXT.manual);
    b.addEventListener('click', () => ctx.go('pick'));
    return b;
  };

  const goButton = (label, role, screenName, cls = 'btn secondary') => {
    const b = el('button', { type: 'button', class: cls, 'data-role': role }, label);
    b.addEventListener('click', () => ctx.go(screenName, { from: 'seek' }));
    return b;
  };

  function build(kind) {
    clearTimeout(refs.arrowTimer);
    refs = {};
    hudLabel?.remove();
    hudLabel = null;
    if (kind === 'travel') {
      hudLabel = el('div', { class: 'hud-label' }, TEXT.travelLabel);
      hud.insertBefore(hudLabel, hud.firstChild);
    }
    const nodes = [];
    if (kind === 'no-fix') {
      refs.status = el('p', { class: 'status big', 'data-role': 'status' });
      refs.stuck = el('p', { class: 'muted', 'data-role': 'stuck-hint' }, TEXT.stuck);
      nodes.push(refs.status, refs.stuck, mapsLink(), manualButton());
    } else if (kind === 'travel') {
      // 路線圖：五個地點依序往下，圓點是現在位置（只每 travelUpdateSeconds 秒更新，沿用 shouldRedraw 的節流）
      refs.route = makeRoute(routeModel(ctx.data, ctx.getProgress(), stop));
      // 下一站卡片：textContent 維持「下一站：{地點名}　還有約 {距離}」，外觀拆成三行
      refs.distance = el('p', { class: 'next-card', 'data-role': 'distance' });
      refs.nextDist = el('span', { class: 'nc-dist' });
      refs.distance.append(
        el('span', { class: 'nc-label' }, '下一站'),
        el('span', { class: 'sr-only' }, '：'),
        el('span', { class: 'nc-site' }, siteNameOf(stop)),
        el('span', { class: 'sr-only' }, '　'),
        el('span', { class: 'nc-far' }, '還有約 '),
      );
      refs.distance.lastChild.append(refs.nextDist);
      nodes.push(
        refs.route.el,
        refs.distance,
        goButton(TEXT.story, 'story-button', 'story', 'btn'), // 前進類：黃銅
        goButton(TEXT.backpack, 'backpack-button', 'backpack'),
        mapsLink(),
      );
    } else if (kind === 'approach' || kind === 'near') {
      refs.arrowSlot = el('div', { class: 'arrow-slot' });
      refs.dial = makeDial();
      refs.arrowSlot.append(refs.dial.el);
      // 距離是整個畫面最大的字；textContent 維持「距離目標約 N 公尺」，數字與單位各自放進 span 方便排版
      refs.distance = el('p', { class: 'status big readout', 'data-role': 'distance' });
      refs.distNum = el('span', { class: 'dist-num' });
      refs.distUnit = el('span', { class: 'dist-unit' });
      refs.distance.append(el('span', { class: 'sr-only' }, '距離目標約 '), refs.distNum, document.createTextNode(' '), refs.distUnit);
      nodes.push(refs.arrowSlot, refs.distance);
      if (kind === 'near') nodes.push(el('p', { class: 'near-hint', 'data-role': 'near-hint' }, TEXT.near));
      refs.chip = el('p', { class: 'chip', 'data-role': 'approach-chip' }, TEXT.approachChip);
      refs.chip.hidden = true;
      if (kind === 'approach') nodes.push(refs.chip);
      refs.hint = el('p', { class: 'muted', 'data-role': 'compass-hint' }, TEXT.noCompassHint);
      refs.poor = el('p', { class: 'notice', 'data-role': 'poor-accuracy', role: 'status' }, TEXT.poorAccuracy);
      refs.compassButton = el('button', { type: 'button', class: 'btn secondary', 'data-role': 'compass-button' },
        TEXT.compass);
      refs.compassButton.addEventListener('click', async () => {
        refs.compassButton.disabled = true;
        await compass.start(); // 要在這個點擊裡呼叫：iOS 的授權對話框需要使用者操作
        if (!disposed) updateBody();
      });
      // 順序：盤面與距離 → 定位不準警告 → 「直接答題」 → 開羅盤與地圖連結。
      // 最常用的「直接答題」與它旁邊提到的警告要在小螢幕（360×740）的第一屏內，不能被次要按鈕擠下去
      nodes.push(refs.poor, manualButton(), refs.hint, refs.compassButton, mapsLink());
    } else {
      // arrived：正常會馬上切到答題畫面；萬一答題畫面不在，留一個可按的出口
      nodes.push(el('p', { class: 'status big', 'data-role': 'status' }, TEXT.arrived), manualButton());
    }
    body.replaceChildren(...nodes);
    drawnKind = kind;
  }

  function updateArrow() {
    if (drawnKind !== 'approach' && drawnKind !== 'near') return;
    clearTimeout(refs.arrowTimer);
    refs.arrowTimer = null;
    const angles = compass.status() === 'granted' ? dialAngles(nav.bearing, heading) : null;
    if (angles === null || !Number.isFinite(angles.ring) || !Number.isFinite(angles.needle)) {
      refs.dial.set(null); // 盤面變暗、不畫北東南西與箭頭
      refs.angle = null;
      refs.arrowMs = null;
      refs.hint.hidden = false;
      refs.chip.hidden = true;
      return;
    }
    const next = unwrapAngle(refs.angle, angles.needle); // 只用箭頭角算節流的變化量
    const now = Date.now();
    if (!shouldUpdateArrow(refs.arrowMs, now, next - refs.angle)) {
      // 感測器約 60 Hz，這裡只約 10 Hz 寫入；留一個補畫，手停下來時盤面也會停在最新角度
      refs.arrowTimer = setTimeout(() => {
        refs.arrowTimer = null;
        if (!disposed) updateArrow();
      }, ARROW_MIN_INTERVAL_MS - (now - refs.arrowMs));
      return;
    }
    refs.angle = next;
    refs.arrowMs = now;
    refs.dial.set(angles);
    refs.hint.hidden = true;
    refs.chip.hidden = false;
  }

  function updateBody() {
    if (drawnKind === 'no-fix') {
      refs.status.textContent = error === 'denied' ? TEXT.denied : TEXT.searching;
      refs.stuck.hidden = !(error === 'unavailable' || error === 'timeout');
    } else if (drawnKind === 'travel') {
      refs.nextDist.textContent = formatDistance(nav.distance);
      const collected = ctx.getProgress().collected;
      const lastId = collected[collected.length - 1];
      const lastStop = lastId === undefined ? null : ctx.data.stops.find((st) => st.id === lastId) ?? null;
      refs.route.setDot(legFraction(lastStop, stop, locator.lastFix()));
    } else if (drawnKind === 'approach' || drawnKind === 'near') {
      const [num, ...unit] = formatDistance(nav.distance).split(' ');
      refs.distNum.textContent = num;
      refs.distUnit.textContent = unit.join(' ');
      refs.poor.hidden = !nav.poorAccuracy;
      refs.compassButton.hidden = !(compass.status() === 'idle' && compass.isSupported());
      refs.compassButton.disabled = false;
      if (refs.compassButton.hidden) refs.compassButton.remove();
      updateArrow();
    }
  }

  function paint(now) {
    clearTimeout(timer);
    timer = null;
    if (nav.kind !== drawnKind) build(nav.kind);
    updateBody();
    lastDrawMs = now;
  }

  // 依這次定位重挑目標。換了目標：記到 ctx、換掉頂端儀表，並強制重建主體
  // （地圖連結、「直接答題」、下一站卡片與路線圖都要跟著新目標）。
  function retarget(fix) {
    const next = pickTarget(ctx.data, ctx.getProgress(), fix, stop.id, settings);
    if (!next || next.id === stop.id) return;
    stop = next;
    ctx.setTargetId(stop.id);
    const fresh = buildHud(ctx.data, ctx.getProgress(), stop);
    hud.replaceWith(fresh);
    hud = fresh;
    // 舊的小標跟著舊儀表離開；build() 會依模式重新放進新儀表
    hudLabel = null;
    drawnKind = null;
    arrivedHandled = false;
  }

  // 暫停自動答題的寶物：這次定位離「那個寶物」nearHintMeters 以上才恢復。
  // GPS 會飄幾公尺，站在寶物上時不能因為偶爾飄出 5 公尺就又被送去答題；
  // 暫停只看那一個寶物，走到別的寶物旁邊照樣自動跳答題。
  // 精度差（與 target.js 同一個定義）的定位不算走開：洞穴裡飄掉一次就解除，下一次好的定位又會跳回答題。
  function releaseSuppress(fix) {
    const heldId = ctx.arrivalSuppressedStop();
    if (heldId === null || !fix) return;
    if (!Number.isFinite(fix.accuracy) || fix.accuracy > settings.poorAccuracyMeters) return;
    const held = ctx.data.stops.find((s) => s.id === heldId);
    if (!held || haversineMeters(fix, held) >= settings.nearHintMeters) ctx.clearArrivalSuppress();
  }

  function handle(next, force = false) {
    nav = next;
    if (nav.kind === 'arrived') {
      paint(Date.now());
      // 剛從答題退出的寶物：留在這裡讓學生按「直接答題」，不要立刻又送回去。
      // 精度差的定位（洞穴、岩縫裡常偏十幾二十公尺）落在 5 公尺內也不算數：留在「到了！」讓學生按「直接答題」，
      // 不設 arrivedHandled，之後一旦來了精度正常、仍在 5 公尺內的定位，才自動進答題
      if (!arrivedHandled && !nav.poorAccuracy && !ctx.arrivalSuppressed(stop.id)) {
        arrivedHandled = true;
        ctx.go('quiz', { stopId: stop.id });
      }
      return;
    }
    arrivedHandled = false;
    const now = Date.now();
    if (force || shouldRedraw(drawnKind, nav.kind, lastDrawMs, now, settings.travelUpdateSeconds)) {
      paint(now);
    } else if (timer === null) {
      // 節流中：留一個補畫，避免之後都沒有新定位時畫面停在舊數字
      const wait = settings.travelUpdateSeconds * 1000 - (now - lastDrawMs);
      timer = setTimeout(() => {
        timer = null;
        if (!disposed) paint(Date.now());
      }, Math.max(0, wait));
    }
  }

  // ---- 訂閱：離開畫面時全部取消，之後的定位不會再碰這個畫面或呼叫 go ----
  const offFix = locator.onFix((fix) => {
    if (disposed) return;
    retarget(fix);
    releaseSuppress(fix);
    handle(computeNavState(fix, stop, settings));
  });
  const offError = locator.onError((e) => {
    if (disposed) return;
    error = e;
    if (drawnKind === 'no-fix') updateBody();
  });
  const offHeading = compass.onHeading((h) => {
    if (disposed) return;
    heading = h;
    updateArrow();
  });

  locator.start(); // 已在跑就沒作用（單一定位器，跨畫面持續暖機）
  releaseSuppress(locator.lastFix());
  handle(nav, true);

  return () => {
    disposed = true;
    clearTimeout(timer);
    clearTimeout(refs.arrowTimer);
    offFix();
    offError();
    offHeading();
  };
}
