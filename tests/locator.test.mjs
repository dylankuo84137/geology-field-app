import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLocator } from '../js/locator.js';

/** 假的 Geolocation：記錄 watch／clear，並可手動送出定位或錯誤。 */
function fakeGeolocation() {
  const geo = {
    nextId: 1,
    watches: new Map(), // id -> {ok, err, options}
    cleared: [],
    watchPosition(ok, err, options) {
      const id = geo.nextId++;
      geo.watches.set(id, { ok, err, options });
      return id;
    },
    clearWatch(id) {
      geo.cleared.push(id);
      geo.watches.delete(id);
    },
    emit(coords, timestamp = 1000) {
      for (const w of [...geo.watches.values()]) w.ok({ coords, timestamp });
    },
    fail(code) {
      for (const w of [...geo.watches.values()]) w.err({ code });
    },
  };
  return geo;
}

/** 假的 document：可改 visibilityState 並觸發 visibilitychange。 */
function fakeDocument() {
  const listeners = new Set();
  const doc = {
    visibilityState: 'visible',
    addEventListener(type, fn) {
      if (type === 'visibilitychange') listeners.add(fn);
    },
    removeEventListener(type, fn) {
      if (type === 'visibilitychange') listeners.delete(fn);
    },
    listenerCount: () => listeners.size,
    setVisibility(state) {
      doc.visibilityState = state;
      for (const fn of [...listeners]) fn();
    },
  };
  return doc;
}

const setup = () => {
  const geolocation = fakeGeolocation();
  const document = fakeDocument();
  const locator = createLocator({ geolocation, document });
  return { geolocation, document, locator };
};

test('start 註冊一個 watch，帶高精度與 maximumAge 30 秒與夠長的 timeout', () => {
  const { geolocation, locator } = setup();
  locator.start();
  assert.equal(geolocation.watches.size, 1);
  const { options } = [...geolocation.watches.values()][0];
  assert.equal(options.enableHighAccuracy, true);
  assert.equal(options.maximumAge, 30000);
  assert.ok(options.timeout >= 30000, `timeout 太短：${options.timeout}`);
});

test('start 兩次不會重複註冊', () => {
  const { geolocation, locator, document } = setup();
  locator.start();
  locator.start();
  assert.equal(geolocation.nextId, 2);
  assert.equal(geolocation.watches.size, 1);
  assert.equal(document.listenerCount(), 1);
});

test('fix 物件格式：{lat, lng, accuracy, timestamp}', () => {
  const { geolocation, locator } = setup();
  const seen = [];
  locator.onFix((f) => seen.push(f));
  locator.start();
  geolocation.emit({ latitude: 24.9, longitude: 121.8, accuracy: 7.5 }, 123456);
  assert.deepEqual(seen, [{ lat: 24.9, lng: 121.8, accuracy: 7.5, timestamp: 123456 }]);
});

test('多個訂閱者都收到；onFix 回傳的函式可取消訂閱', () => {
  const { geolocation, locator } = setup();
  const a = [];
  const b = [];
  const offA = locator.onFix((f) => a.push(f));
  locator.onFix((f) => b.push(f));
  locator.start();
  geolocation.emit({ latitude: 1, longitude: 2, accuracy: 3 });
  offA();
  geolocation.emit({ latitude: 4, longitude: 5, accuracy: 6 });
  assert.equal(a.length, 1);
  assert.equal(b.length, 2);
});

test('回呼中取消自己的訂閱不影響其他訂閱者', () => {
  const { geolocation, locator } = setup();
  const b = [];
  const offA = locator.onFix(() => offA());
  locator.onFix((f) => b.push(f));
  locator.start();
  geolocation.emit({ latitude: 1, longitude: 2, accuracy: 3 });
  assert.equal(b.length, 1);
});

test('某個訂閱者丟錯不會擋住其他訂閱者', () => {
  const { geolocation, locator } = setup();
  const b = [];
  locator.onFix(() => { throw new Error('boom'); });
  locator.onFix((f) => b.push(f));
  locator.start();
  geolocation.emit({ latitude: 1, longitude: 2, accuracy: 3 });
  assert.equal(b.length, 1);
});

test('錯誤碼對應：1 denied、2 unavailable、3 timeout', () => {
  const { geolocation, locator } = setup();
  const errors = [];
  locator.onError((e) => errors.push(e));
  locator.start();
  geolocation.fail(1);
  geolocation.fail(2);
  geolocation.fail(3);
  geolocation.fail(99);
  assert.deepEqual(errors, ['denied', 'unavailable', 'timeout', 'unavailable']);
});

test('頁面回到 visible：清掉舊 watch、重新註冊新的', () => {
  const { geolocation, locator, document } = setup();
  locator.start();
  const firstId = [...geolocation.watches.keys()][0];
  document.setVisibility('hidden');
  document.setVisibility('visible');
  assert.deepEqual(geolocation.cleared, [firstId]);
  assert.equal(geolocation.watches.size, 1);
  assert.notEqual([...geolocation.watches.keys()][0], firstId);
});

test('頁面變 hidden：什麼都不動（不清、不重註冊）', () => {
  const { geolocation, locator, document } = setup();
  locator.start();
  document.setVisibility('hidden');
  assert.deepEqual(geolocation.cleared, []);
  assert.equal(geolocation.nextId, 2);
  assert.equal(geolocation.watches.size, 1);
});

test('重新註冊後，新 watch 的定位仍送到原本的訂閱者', () => {
  const { geolocation, locator, document } = setup();
  const seen = [];
  locator.onFix((f) => seen.push(f));
  locator.start();
  document.setVisibility('hidden');
  document.setVisibility('visible');
  geolocation.emit({ latitude: 1, longitude: 2, accuracy: 3 });
  assert.equal(seen.length, 1);
});

test('stop：清掉 watch、移除 visibilitychange 監聽；之後回到 visible 不會再註冊', () => {
  const { geolocation, locator, document } = setup();
  locator.start();
  const id = [...geolocation.watches.keys()][0];
  locator.stop();
  assert.deepEqual(geolocation.cleared, [id]);
  assert.equal(geolocation.watches.size, 0);
  assert.equal(document.listenerCount(), 0);
  document.setVisibility('hidden');
  document.setVisibility('visible');
  assert.equal(geolocation.watches.size, 0);
});

test('stop 之後可以再 start；沒 start 就 stop 也不會壞', () => {
  const { geolocation, locator } = setup();
  locator.stop();
  locator.start();
  locator.stop();
  locator.start();
  assert.equal(geolocation.watches.size, 1);
});

test('lastFix／lastError：新訂閱者（換畫面後）可以讀到目前狀態；成功定位後清掉錯誤', () => {
  const { geolocation, locator } = setup();
  assert.equal(locator.lastFix(), null);
  assert.equal(locator.lastError(), null);
  locator.start();
  geolocation.fail(3);
  assert.equal(locator.lastError(), 'timeout');
  geolocation.emit({ latitude: 1, longitude: 2, accuracy: 3 }, 77);
  assert.deepEqual(locator.lastFix(), { lat: 1, lng: 2, accuracy: 3, timestamp: 77 });
  assert.equal(locator.lastError(), null);
});

test('瀏覽器沒有定位功能：start 不丟錯，回報 unavailable', () => {
  const document = fakeDocument();
  const locator = createLocator({ geolocation: null, document });
  const errors = [];
  locator.onError((e) => errors.push(e));
  locator.start();
  assert.deepEqual(errors, ['unavailable']);
  assert.equal(locator.lastError(), 'unavailable');
});

test('accuracy 缺漏時不是有限數字也照樣送出（交給導航邏輯判斷）', () => {
  const { geolocation, locator } = setup();
  const seen = [];
  locator.onFix((f) => seen.push(f));
  locator.start();
  geolocation.emit({ latitude: 1, longitude: 2, accuracy: null });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].accuracy, null);
});
