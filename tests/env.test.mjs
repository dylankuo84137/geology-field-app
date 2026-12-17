import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectEnvironment } from '../js/env.js';

const IPHONE_SAFARI =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';
const ANDROID_CHROME =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36';
const IPHONE_LINE = IPHONE_SAFARI + ' Line/14.5.0';
const ANDROID_LINE = ANDROID_CHROME + ' Line/14.5.0/IAB';
const IPHONE_FB = IPHONE_SAFARI + ' [FBAN/FBIOS;FBAV/450.0.0.0.0;FBDV/iPhone14,5]';
const ANDROID_FB = ANDROID_CHROME + ' [FB_IAB/FB4A;FBAV/450.0.0.0.0;]';
const IPHONE_IG = IPHONE_SAFARI + ' Instagram 330.0.0.0.0';

const env = (userAgent, standalone = false) => detectEnvironment({ userAgent, standalone });

test('LINE 內建瀏覽器', () => {
  assert.equal(env(IPHONE_LINE).inAppBrowser, 'line');
  assert.equal(env(ANDROID_LINE).inAppBrowser, 'line');
});

test('Facebook 內建瀏覽器（FBAN／FBAV）', () => {
  assert.equal(env(IPHONE_FB).inAppBrowser, 'facebook');
  assert.equal(env(ANDROID_FB).inAppBrowser, 'facebook');
});

test('Instagram 內建瀏覽器', () => {
  assert.equal(env(IPHONE_IG).inAppBrowser, 'instagram');
});

test('一般 Safari／Chrome 不是內建瀏覽器', () => {
  assert.equal(env(IPHONE_SAFARI).inAppBrowser, null);
  assert.equal(env(ANDROID_CHROME).inAppBrowser, null);
});

test('isIOS：iPhone／iPad 為 true，Android 為 false', () => {
  assert.equal(env(IPHONE_SAFARI).isIOS, true);
  assert.equal(env(IPHONE_LINE).isIOS, true);
  assert.equal(env('Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X)').isIOS, true);
  assert.equal(env(ANDROID_CHROME).isIOS, false);
});

test('isStandalone 照傳入值', () => {
  assert.equal(env(IPHONE_SAFARI, true).isStandalone, true);
  assert.equal(env(IPHONE_SAFARI, false).isStandalone, false);
});

test('缺少或非字串的 userAgent 不丟錯', () => {
  assert.deepEqual(detectEnvironment({ userAgent: undefined, standalone: false }),
    { inAppBrowser: null, isIOS: false, isStandalone: false });
  assert.deepEqual(detectEnvironment({}),
    { inAppBrowser: null, isIOS: false, isStandalone: false });
});
