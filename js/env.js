// 環境偵測：純函式，只看傳入的 userAgent 與 standalone，不碰 window。

/**
 * 判斷是否在 LINE／Facebook／Instagram 內建瀏覽器、是否為 iOS、是否已加到主畫面。
 * @param {{userAgent?:string, standalone?:boolean}} input
 * @returns {{inAppBrowser:'line'|'facebook'|'instagram'|null, isIOS:boolean, isStandalone:boolean}}
 */
export function detectEnvironment(input) {
  const ua = typeof input?.userAgent === 'string' ? input.userAgent : '';
  let inAppBrowser = null;
  if (/\bLine\//i.test(ua)) inAppBrowser = 'line';
  else if (/FBAN|FBAV|FB_IAB/.test(ua)) inAppBrowser = 'facebook';
  else if (/Instagram/i.test(ua)) inAppBrowser = 'instagram';
  return {
    inAppBrowser,
    isIOS: /iPhone|iPad|iPod/.test(ua),
    isStandalone: input?.standalone === true,
  };
}
