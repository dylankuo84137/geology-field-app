// 走過的畫面串列（trail）：手機返回鍵的純邏輯，不碰 DOM 也不碰 history。
// entry 是 {name, params}；trail 是 entry 陣列，最後一個就是目前畫面。
// app.js 依這裡的規劃去 pushState／replaceState／history.go，並在 popstate 時掛回對應畫面。

/** 暫時畫面：答題與剛領卡（非回顧）。離開它時不留在返回鍵的路上。 */
export function isTransient(entry) {
  if (entry.name === 'quiz') return true;
  return entry.name === 'card' && !(entry.params && entry.params.review === true);
}

/**
 * 要去 entry 時該怎麼更新歷史。
 * - replace：取代最後一個 entry（steps 為 0）
 * - push：接在最後面
 * - unwind：entry 在 trail 裡走過了，退回那一層（steps = 要 history.go(-steps) 的層數），新 params 取代舊的
 * opts.replace 為 true 時一律取代最後一個。回傳新的 trail，不改動傳入的陣列。
 */
export function planGo(trail, entry, opts = {}) {
  if (trail.length === 0) return { action: 'replace', trail: [entry], steps: 0 };
  const top = trail.length - 1;
  if (opts.replace === true) return { action: 'replace', trail: [...trail.slice(0, top), entry], steps: 0 };
  if (!isTransient(entry)) {
    for (let i = top; i >= 0; i -= 1) {
      if (trail[i].name !== entry.name || isTransient(trail[i])) continue;
      if (i === top) return { action: 'replace', trail: [...trail.slice(0, top), entry], steps: 0 };
      return { action: 'unwind', trail: [...trail.slice(0, i), entry], steps: top - i };
    }
  }
  if (isTransient(trail[top])) return { action: 'replace', trail: [...trail.slice(0, top), entry], steps: 0 };
  return { action: 'push', trail: [...trail, entry], steps: 0 };
}

/**
 * popstate 收到 state（{n} 或 null）時該做什麼。
 * - show：掛上 trail[index]
 * - jump：層級超出 trail（例如瀏覽器往前），用 history.go(delta) 退回目前這一層
 * - ignore：不是我們留下的紀錄
 */
export function planPop(trail, state) {
  const n = state && state.n;
  if (!Number.isInteger(n) || n < 0) return { action: 'ignore' };
  const top = trail.length - 1;
  if (n <= top) return { action: 'show', index: n };
  return { action: 'jump', delta: top - n };
}
