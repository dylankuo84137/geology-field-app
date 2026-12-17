// 路由與 ctx。每個 screen 檔 export mount(root, ctx, params)，回傳值若為函式則在切換畫面時當清理用。
import { loadProgress, saveProgress, collect, createProgress, resetProgress, isComplete, STORAGE_KEY } from './progress.js';
import { registerServiceWorker } from './offline.js';
import { createLocator } from './locator.js';
import { createCompass } from './compass.js';
import { parseSim, createSimGeolocation, createSimCompass, createMemoryStorage } from './sim.js';
import { planGo, planPop } from './trail.js';
import * as preflight from './screens/preflight.js';
import * as help from './screens/help.js';
import * as seek from './screens/seek.js';
import * as pick from './screens/pick.js';
import * as quiz from './screens/quiz.js';
import * as card from './screens/card.js';
import * as backpack from './screens/backpack.js';
import * as story from './screens/story.js';
import * as finale from './screens/finale.js';

// 畫面登錄表：名稱 -> 模組。
const screens = { preflight, help, seek, pick, quiz, card, backpack, story, finale };

/**
 * 登錄（或替換）一個畫面。給之後的 task 與端到端測試用：
 * 測試可在頁面裡 `(await import('./js/app.js')).registerScreen(...)` 放一個假畫面。
 */
export function registerScreen(name, module) {
  screens[name] = module;
}

/** 取得 localStorage；Safari 無痕或被封鎖時「存取」本身就可能丟錯，所以要包起來。 */
function getStorage() {
  try {
    return window.localStorage || null;
  } catch {
    return null;
  }
}

async function loadData() {
  const res = await fetch(new URL('data/stops.json', document.baseURI));
  if (!res.ok) throw new Error(`data/stops.json ${res.status}`);
  return res.json();
}

function showFatal(root) {
  root.replaceChildren();
  const box = document.createElement('main');
  box.className = 'error';
  box.textContent = '資料載入失敗，請確認網路後重新整理頁面。';
  root.append(box);
}

async function start() {
  registerServiceWorker(); // 不等它：離線快取在背景進行，不能拖慢第一個畫面（它也不會丟出例外）
  const root = document.getElementById('app');
  let data;
  try {
    data = await loadData();
  } catch {
    showFatal(root);
    return;
  }

  // 每個畫面都從最上面開始：不要讓瀏覽器在返回時還原上次的捲動位置
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';

  // 模擬模式（網址帶 gps）：位置、羅盤、進度全換成假的，完全不碰 localStorage 與真的定位
  const sim = parseSim(window.location.search, data.stops);
  let storage;
  let geolocation;
  let compass;
  if (sim) {
    for (const warning of sim.warnings) console.warn(warning);
    storage = createMemoryStorage(
      sim.collected.length > 0 ? { [STORAGE_KEY]: { version: 1, collected: sim.collected } } : {},
    );
    geolocation = createSimGeolocation(sim.fix);
    compass = createSimCompass(sim.heading);
  } else {
    storage = getStorage();
    geolocation = globalThis.navigator?.geolocation ?? null;
    compass = createCompass();
  }
  const loaded = loadProgress(storage, data.stops);
  let progress = loaded.progress;
  let cleanup = null; // 目前畫面的清理函式；只有「目前畫面」擁有它
  let navigation = 0; // 每次切換遞增，用來辨認 mount 途中是否又切走了

  const runCleanup = (fn) => {
    if (typeof fn !== 'function') return;
    try {
      fn();
    } catch {
      /* 清理丟錯不能擋住畫面切換 */
    }
  };

  let trail = []; // 走過的畫面（最後一個是目前畫面），與瀏覽器歷史紀錄一一對應
  let expectedPop = null; // 自己呼叫 history.go 退回時，預期 popstate 帶回來的層級
  let pendingOps = []; // 退回還沒完成（history.go 是非同步的）時，後面的歷史操作先排隊
  let popTimer = null;
  let backBusy = false; // ctx.back() 已送出、popstate 還沒回來：重複點擊不再多退一層
  let backTimer = null;
  // 從答題退出（返回鍵）的寶物：尋寶畫面不再自動跳它的答題，
  // 要走到離它 settings.nearHintMeters 以外才恢復（只對這一個寶物有效）
  let arrivalSuppressedFor = null;
  // 尋寶畫面上一次的目標寶物編號（跨畫面保留：從背包、故事回來不會重新跳；重新整理後歸零）
  let targetId = null;
  // 這次開著期間剛收齊、破關動畫還沒播（不存檔：重新整理後不再自動播，改由故事畫面重播）
  let finalePending = false;

  /** 依序執行排隊的歷史操作；遇到退回就停，等 popstate 回來再繼續。 */
  function flushHistory() {
    while (expectedPop === null && pendingOps.length > 0) pendingOps.shift()();
  }
  function finishPop() {
    clearTimeout(popTimer);
    popTimer = null;
    expectedPop = null;
    flushHistory();
  }

  /** 清理上一個畫面、掛上新畫面。ctx.go 與 popstate 共用；不碰歷史紀錄。 */
  function showScreen(name, params) {
    const screen = screens[name];
    if (!screen) return false;
    const previous = cleanup;
    cleanup = null;
    runCleanup(previous);
    const mine = ++navigation;
    root.replaceChildren();
    const holder = document.createElement('div');
    holder.dataset.screen = name;
    root.append(holder);
    const result = screen.mount(holder, ctx, params);
    if (mine === navigation) {
      cleanup = typeof result === 'function' ? result : null;
    } else {
      // mount 途中又切到別的畫面（內層已是目前畫面）：這個畫面已經不在了，立刻收掉它自己
      runCleanup(result);
    }
    window.scrollTo(0, 0);
    return true;
  }

  const ctx = {
    data,
    storageStatus: loaded.status, // 'ok' | 'fresh' | 'corrupt' | 'unavailable'
    getProgress: () => progress,
    /** 領卡（冪等：重複或不存在的編號回傳同一份進度，不再存檔）。回傳目前進度。 */
    collect(stopId) {
      const next = collect(progress, stopId, data.stops);
      if (next !== progress) {
        if (!isComplete(progress, data.stops) && isComplete(next, data.stops)) finalePending = true;
        progress = next; // 先更新記憶體：儲存不可用或寫入失敗時，這次開著期間仍可繼續玩
        saveProgress(storage, progress);
      }
      return progress;
    },
    /** 破關動畫要不要播：剛從「未收齊」變「收齊」時回傳 true；讀一次就清掉。 */
    takeFinalePending() {
      const pending = finalePending;
      finalePending = false;
      return pending;
    },
    /** 重新開始：清掉儲存的進度，並把記憶體裡的進度換成全新的（之後由呼叫的畫面決定要去哪）。 */
    reset() {
      arrivalSuppressedFor = null;
      targetId = null;
      finalePending = false;
      resetProgress(storage);
      progress = createProgress();
      return progress;
    },
    /**
     * 切換畫面；畫面尚未登錄時什麼都不做並回傳 false。
     * 同時照 trail.js 的規劃更新瀏覽器歷史紀錄，讓手機返回鍵能退回走過的畫面。
     * opts.replace：取代目前這一層，不留在返回鍵的路上（例如自動跳轉）。
     */
    go(name, params = {}, opts = {}) {
      if (!Object.hasOwn(screens, name)) return false; // 'constructor' 之類繼承來的名稱不算
      if (!screens[name]) return false;
      // 歷史紀錄要在掛畫面之前更新：畫面的 mount 裡可能又呼叫 go
      const plan = planGo(trail, { name, params }, opts);
      trail = plan.trail;
      const state = { n: trail.length - 1 };
      pendingOps.push(() => {
        if (plan.action === 'push') history.pushState(state, '');
        else if (plan.action === 'replace') history.replaceState(state, '');
        else {
          expectedPop = state.n; // 這次退回是我們自己要的：popstate 來時畫面已經掛好，不必再掛
          popTimer = setTimeout(finishPop, 1500); // popstate 萬一沒來，不能讓後面的操作永遠排著
          history.go(-plan.steps);
        }
      });
      flushHistory();
      return showScreen(name, params);
    },
    /** 退回上一層（等同手機返回鍵）。回傳有沒有上一層可退。 */
    back() {
      if (trail.length <= 1) return false;
      if (backBusy || expectedPop !== null) return true; // 上一次退回還沒完成
      backBusy = true;
      backTimer = setTimeout(() => { backBusy = false; }, 600);
      history.back();
      return true;
    },
    canGoBack: () => trail.length > 1,
    arrivalSuppressed: (stopId) => arrivalSuppressedFor === stopId,
    /** 目前暫停自動答題的寶物編號；沒有就是 null。 */
    arrivalSuppressedStop: () => arrivalSuppressedFor,
    clearArrivalSuppress() {
      arrivalSuppressedFor = null;
    },
    /** 尋寶畫面目前的目標寶物編號（還沒挑過或重新開始後是 null）。 */
    getTargetId: () => targetId,
    setTargetId(id) {
      targetId = id;
    },
    geolocation, // 一般模式是 navigator.geolocation；模擬模式是假的（出發前檢查也用它）
    locator: createLocator({ geolocation }), // 單一定位器：跨畫面持續暖機，各畫面自己訂閱與取消
    compass, // 單一羅盤：由使用者點「開啟方向箭頭」才啟動（模擬模式是假的）
  };

  // 手機返回鍵：退回走過的畫面（trail 與歷史紀錄的對應見 trail.js）
  window.addEventListener('popstate', (event) => {
    backBusy = false;
    clearTimeout(backTimer);
    if (expectedPop !== null && event.state && event.state.n === expectedPop) {
      finishPop(); // 自己退回的：畫面已在 go() 裡掛好，只要繼續做排隊的歷史操作
      return;
    }
    clearTimeout(popTimer);
    popTimer = null;
    expectedPop = null;
    pendingOps = []; // 使用者在退回途中又按了返回鍵：放掉排隊的操作，照使用者按的處理
    const plan = planPop(trail, event.state);
    if (plan.action === 'jump') {
      history.go(plan.delta); // 層級超出 trail（例如往前）：退回目前這一層
    } else if (plan.action === 'show') {
      const top = trail.length - 1;
      const leaving = trail[top];
      if (leaving && leaving.name === 'quiz' && leaving.params) arrivalSuppressedFor = leaving.params.stopId;
      let index = plan.index;
      if (index < top - 1) {
        // 返回鍵一次只退一層。瀏覽器可能跳過沒有使用者操作而新增的紀錄（例如自動進入的答題），
        // 退過頭了就用程式往前補回緊鄰的上一層。
        index = top - 1;
        expectedPop = index;
        popTimer = setTimeout(finishPop, 1500);
        history.go(index - plan.index);
      }
      trail = trail.slice(0, index + 1);
      const { name, params } = trail[index];
      showScreen(name, params);
    }
  });

  // 起始畫面一律是出發前檢查（含重新整理後）；模擬模式可用 start=seek 直接進尋寶畫面
  ctx.go(sim && sim.start === 'seek' ? 'seek' : 'preflight');
}

start();
