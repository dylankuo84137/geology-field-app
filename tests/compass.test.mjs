import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCompass, headingFromEvent } from '../js/compass.js';

test('headingFromEvent：webkitCompassHeading 優先（即使有 alpha）', () => {
  assert.equal(headingFromEvent({ webkitCompassHeading: 123.5, alpha: 10, absolute: true }), 123.5);
  assert.equal(headingFromEvent({ webkitCompassHeading: 0 }), 0);
});

test('headingFromEvent：絕對事件的 alpha 換算成 (360 - alpha) % 360', () => {
  assert.equal(headingFromEvent({ alpha: 90, absolute: true }), 270);
  assert.equal(headingFromEvent({ alpha: 0, absolute: true }), 0);
  assert.equal(headingFromEvent({ alpha: 350, absolute: true }), 10);
  assert.equal(headingFromEvent({ type: 'deviceorientationabsolute', alpha: 270 }), 90);
});

test('headingFromEvent：相對事件（沒有 absolute）的 alpha 不可用', () => {
  assert.equal(headingFromEvent({ alpha: 90, absolute: false }), null);
  assert.equal(headingFromEvent({ type: 'deviceorientation', alpha: 90 }), null);
});

test('headingFromEvent：null／NaN／undefined／非數字一律回 null，絕不回 NaN', () => {
  for (const e of [
    null, undefined, {}, { alpha: null, absolute: true }, { alpha: NaN, absolute: true },
    { alpha: undefined, absolute: true }, { alpha: '90', absolute: true },
    { webkitCompassHeading: NaN }, { webkitCompassHeading: null, alpha: NaN },
    { webkitCompassHeading: Infinity },
  ]) {
    const h = headingFromEvent(e);
    assert.equal(h, null, JSON.stringify(e));
  }
});

test('headingFromEvent：結果落在 [0, 360)', () => {
  assert.equal(headingFromEvent({ webkitCompassHeading: 360 }), 0);
  assert.equal(headingFromEvent({ webkitCompassHeading: -10 }), 350);
  assert.equal(headingFromEvent({ alpha: 360, absolute: true }), 0);
  assert.equal(headingFromEvent({ alpha: -30, absolute: true }), 30);
});

/** 假 window：有事件註冊與派送；可指定 DeviceOrientationEvent 與有沒有 ondeviceorientationabsolute。 */
function fakeWindow({ DeviceOrientationEvent, absolute = true } = {}) {
  const listeners = new Map();
  const win = {
    DeviceOrientationEvent,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    count: (type) => listeners.get(type)?.size ?? 0,
    dispatch(type, props) {
      for (const fn of [...(listeners.get(type) ?? [])]) fn({ type, ...props });
    },
  };
  if (absolute) win.ondeviceorientationabsolute = null;
  return win;
}

test('Android：監聽 deviceorientationabsolute，換算 360 - alpha，回 granted', async () => {
  const win = fakeWindow({ DeviceOrientationEvent: function () {} });
  const compass = createCompass({ window: win });
  const seen = [];
  compass.onHeading((h) => seen.push(h));
  assert.equal(await compass.start(), 'granted');
  assert.equal(compass.status(), 'granted');
  win.dispatch('deviceorientationabsolute', { alpha: 90, absolute: true });
  win.dispatch('deviceorientationabsolute', { alpha: null, absolute: true });
  assert.deepEqual(seen, [270, null]);
});

test('沒有 deviceorientationabsolute（只有相對事件）：回 unavailable，不監聽', async () => {
  const win = fakeWindow({ DeviceOrientationEvent: function () {}, absolute: false });
  const compass = createCompass({ window: win });
  assert.equal(await compass.start(), 'unavailable');
  assert.equal(compass.status(), 'unavailable');
  assert.equal(win.count('deviceorientation'), 0);
  assert.equal(win.count('deviceorientationabsolute'), 0);
});

test('沒有 DeviceOrientationEvent：unavailable', async () => {
  const compass = createCompass({ window: fakeWindow({}) });
  assert.equal(await compass.start(), 'unavailable');
});

test('iOS：呼叫 requestPermission，granted 後用 webkitCompassHeading', async () => {
  let asked = 0;
  const DOE = function () {};
  DOE.requestPermission = async () => { asked += 1; return 'granted'; };
  const win = fakeWindow({ DeviceOrientationEvent: DOE, absolute: false });
  const compass = createCompass({ window: win });
  const seen = [];
  compass.onHeading((h) => seen.push(h));
  assert.equal(await compass.start(), 'granted');
  assert.equal(asked, 1);
  win.dispatch('deviceorientation', { webkitCompassHeading: 45 });
  win.dispatch('deviceorientation', { alpha: 10, absolute: false }); // 沒有 webkitCompassHeading
  assert.deepEqual(seen, [45, null]);
});

test('iOS：requestPermission 被拒絕或丟錯，回 denied 且不監聽', async () => {
  for (const impl of [async () => 'denied', async () => { throw new Error('NotAllowedError'); }]) {
    const DOE = function () {};
    DOE.requestPermission = impl;
    const win = fakeWindow({ DeviceOrientationEvent: DOE, absolute: false });
    const compass = createCompass({ window: win });
    assert.equal(await compass.start(), 'denied');
    assert.equal(compass.status(), 'denied');
    assert.equal(win.count('deviceorientation'), 0);
  }
});

test('start 重複呼叫不會重複監聽；stop 移除監聽並回到 idle', async () => {
  const win = fakeWindow({ DeviceOrientationEvent: function () {} });
  const compass = createCompass({ window: win });
  assert.equal(compass.status(), 'idle');
  await compass.start();
  await compass.start();
  assert.equal(win.count('deviceorientationabsolute'), 1);
  compass.stop();
  assert.equal(win.count('deviceorientationabsolute'), 0);
  assert.equal(compass.status(), 'idle');
});

test('onHeading 回傳取消訂閱的函式；lastHeading 記住最新值', async () => {
  const win = fakeWindow({ DeviceOrientationEvent: function () {} });
  const compass = createCompass({ window: win });
  const seen = [];
  const off = compass.onHeading((h) => seen.push(h));
  await compass.start();
  win.dispatch('deviceorientationabsolute', { alpha: 180, absolute: true });
  off();
  win.dispatch('deviceorientationabsolute', { alpha: 90, absolute: true });
  assert.deepEqual(seen, [180]);
  assert.equal(compass.lastHeading(), 270);
});

test('isSupported：有 DeviceOrientationEvent 才為 true', () => {
  assert.equal(createCompass({ window: fakeWindow({}) }).isSupported(), false);
  assert.equal(createCompass({ window: fakeWindow({ DeviceOrientationEvent: function () {} }) }).isSupported(), true);
});
