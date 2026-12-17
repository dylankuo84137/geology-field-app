// 羅盤：iOS 用 DeviceOrientationEvent.requestPermission（必須在使用者點擊中呼叫 start）與
// webkitCompassHeading；Android／其他用 deviceorientationabsolute 的 360 - alpha。
// 朝向一律是 [0, 360) 的有限數字，或 null（沒有可用資料）；絕不送出 NaN。

const normalize = (deg) => ((deg % 360) + 360) % 360;

/**
 * 由一個方向事件算出手機朝向（度，北 0 順時針）。
 * webkitCompassHeading 優先；否則只有「絕對」事件（absolute 為 true，或事件本身是
 * deviceorientationabsolute）的 alpha 可用；相對事件的 alpha 沒有北方意義，回 null。
 * @returns {number|null}
 */
export function headingFromEvent(e) {
  if (!e) return null;
  if (Number.isFinite(e.webkitCompassHeading)) return normalize(e.webkitCompassHeading);
  const isAbsolute = e.absolute === true || e.type === 'deviceorientationabsolute';
  if (isAbsolute && Number.isFinite(e.alpha)) return normalize(360 - e.alpha);
  return null;
}

/**
 * @param {{window?: Window}} [opts] 測試時注入假的 window
 * @returns {{start(): Promise<'granted'|'denied'|'unavailable'>, onHeading(cb:(deg:number|null)=>void): () => void,
 *   stop(): void, status(): 'idle'|'granted'|'denied'|'unavailable', lastHeading(): number|null, isSupported(): boolean}}
 */
export function createCompass(opts = {}) {
  const win = opts.window ?? globalThis.window;
  const listeners = new Set();
  let state = 'idle';
  let heading = null;
  let attached = null; // { type, handler }

  const onEvent = (e) => {
    heading = headingFromEvent(e);
    for (const cb of [...listeners]) {
      try {
        cb(heading);
      } catch {
        /* 訂閱者的錯誤不該中斷羅盤 */
      }
    }
  };

  const attach = (type) => {
    win.addEventListener(type, onEvent);
    attached = type;
  };

  const detach = () => {
    if (attached) win.removeEventListener(attached, onEvent);
    attached = null;
  };

  return {
    /** 裝置可能有羅盤（有方向事件 API）；真的能不能用要看 start() 的結果。 */
    isSupported: () => Boolean(win?.DeviceOrientationEvent),
    status: () => state,
    lastHeading: () => heading,
    /** 要在使用者點擊的處理函式裡呼叫（iOS 的授權對話框有此限制）。 */
    async start() {
      if (state === 'granted') return 'granted';
      const DOE = win?.DeviceOrientationEvent;
      if (!DOE) {
        state = 'unavailable';
        return state;
      }
      if (typeof DOE.requestPermission === 'function') {
        // iOS：不能在這之前 await 別的東西，否則會失去「使用者點擊」的資格
        let answer;
        try {
          answer = await DOE.requestPermission();
        } catch {
          answer = 'denied';
        }
        if (answer !== 'granted') {
          state = 'denied';
          return state;
        }
        attach('deviceorientation');
        state = 'granted';
        return state;
      }
      // Android／其他：只認「絕對」朝向事件；只有相對事件的話算不可用
      if (!('ondeviceorientationabsolute' in win)) {
        state = 'unavailable';
        return state;
      }
      attach('deviceorientationabsolute');
      state = 'granted';
      return state;
    },
    stop() {
      detach();
      state = 'idle';
      heading = null;
    },
    /** @returns {() => void} 取消訂閱 */
    onHeading(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };
}
