import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { haversineMeters } from '../js/geo.js';
import {
  computeNavState, arrowRotation, dialAngles,
  stepLeave, leaveRecheckDelay, LEAVE_MIN_SAMPLES, LEAVE_MIN_MS, LEAVE_RECHECK_MARGIN_MS,
} from '../js/navstate.js';

const data = JSON.parse(
  readFileSync(new URL('../data/stops.json', import.meta.url), 'utf8')
);
// 邊界值一律取自 data/stops.json 的 settings，不在測試裡另寫死
const settings = data.settings;
assert.deepEqual(
  [
    settings.arriveMeters,
    settings.nearHintMeters,
    settings.travelModeMeters,
    settings.poorAccuracyMeters,
  ],
  [5, 10, 800, 25]
);

const target = { lat: 24.910519, lng: 121.876436 };
// 在目標正南方（緯度差）約 meters 公尺處放一個定位點
const M_PER_DEG_LAT = 111195; // 與 geo.js 球半徑 6371008.8 m 一致（約）
const fixAt = (meters, accuracy = 5) => ({
  lat: target.lat - meters / M_PER_DEG_LAT,
  lng: target.lng,
  accuracy,
  timestamp: 0,
});
// 緯度位移會產生浮點誤差，所以用「實際算出的距離」當邊界來斷言
const distOf = (fix) => haversineMeters(fix, target);

test('fix 為 null → no-fix，distance/bearing/accuracy 皆 null', () => {
  const s = computeNavState(null, target, settings);
  assert.equal(s.kind, 'no-fix');
  assert.equal(s.distance, null);
  assert.equal(s.bearing, null);
  assert.equal(s.accuracy, null);
});

test('距離 4.9 → arrived；約 5.0 → near（arrived 為嚴格小於）', () => {
  assert.equal(computeNavState(fixAt(4.9), target, settings).kind, 'arrived');
  assert.equal(computeNavState(fixAt(5.2), target, settings).kind, 'near');
});

test('距離 9.9 → near；約 10.2 → approach（nearHintMeters 10）', () => {
  assert.equal(computeNavState(fixAt(9.9), target, settings).kind, 'near');
  assert.equal(computeNavState(fixAt(10.2), target, settings).kind, 'approach');
});

test('距離 799 → approach；約 800.5 → travel', () => {
  assert.equal(computeNavState(fixAt(799), target, settings).kind, 'approach');
  assert.equal(computeNavState(fixAt(800.5), target, settings).kind, 'travel');
});

test('邊界精確性：距離恰等於門檻時屬較遠一級（< 為嚴格小於）', () => {
  const fix = fixAt(300);
  const d = distOf(fix);
  const kindWith = (over) =>
    computeNavState(fix, target, { ...settings, ...over }).kind;
  const huge = 1e9;
  // arrive：門檻 == d → 不算到達；門檻略大於 d → 到達
  assert.equal(
    kindWith({ arriveMeters: d, nearHintMeters: 400, travelModeMeters: huge }),
    'near'
  );
  assert.equal(
    kindWith({ arriveMeters: d + 1e-9, nearHintMeters: 400, travelModeMeters: huge }),
    'arrived'
  );
  // near：門檻 == d → approach；略大 → near
  assert.equal(
    kindWith({ arriveMeters: 5, nearHintMeters: d, travelModeMeters: huge }),
    'approach'
  );
  assert.equal(
    kindWith({ arriveMeters: 5, nearHintMeters: d + 1e-9, travelModeMeters: huge }),
    'near'
  );
  // travel：門檻 == d → travel；略大 → approach
  assert.equal(
    kindWith({ arriveMeters: 5, nearHintMeters: 25, travelModeMeters: d }),
    'travel'
  );
  assert.equal(
    kindWith({ arriveMeters: 5, nearHintMeters: 25, travelModeMeters: d + 1e-9 }),
    'approach'
  );
});

test('函式使用傳入的 settings，不寫死數字', () => {
  const fix = fixAt(100);
  assert.equal(computeNavState(fix, target, settings).kind, 'approach');
  assert.equal(
    computeNavState(fix, target, { ...settings, arriveMeters: 200 }).kind,
    'arrived'
  );
  assert.equal(
    computeNavState(fix, target, { ...settings, travelModeMeters: 50 }).kind,
    'travel'
  );
});

test('回傳 distance、bearing、accuracy', () => {
  const fix = fixAt(100, 7);
  const s = computeNavState(fix, target, settings);
  assert.ok(Math.abs(s.distance - 100) < 1);
  assert.ok(Math.abs(s.bearing - 0) < 0.5 || Math.abs(s.bearing - 360) < 0.5); // 目標在正北
  assert.equal(s.accuracy, 7);
});

test('accuracy 26 → poorAccuracy true；25 → false（> 為嚴格大於）', () => {
  assert.equal(computeNavState(fixAt(100, 26), target, settings).poorAccuracy, true);
  assert.equal(computeNavState(fixAt(100, 25), target, settings).poorAccuracy, false);
  assert.equal(computeNavState(fixAt(100, 0), target, settings).poorAccuracy, false);
});

test('accuracy 為 NaN／undefined／Infinity → poorAccuracy true，不丟錯', () => {
  for (const acc of [NaN, undefined, Infinity]) {
    const fix = { ...fixAt(100), accuracy: acc }; // 不經預設參數，確保真的是 undefined
    assert.ok(!Number.isFinite(fix.accuracy));
    const s = computeNavState(fix, target, settings);
    assert.equal(s.poorAccuracy, true, `accuracy=${acc}`);
    assert.equal(s.kind, 'approach');
  }
});

test('no-fix 時 poorAccuracy 為 false', () => {
  assert.equal(computeNavState(null, target, settings).poorAccuracy, false);
});

test('arrowRotation：目標方位減手機朝向，結果 0–360', () => {
  assert.equal(arrowRotation(90, 30), 60);
  assert.equal(arrowRotation(10, 350), 20);
  assert.equal(arrowRotation(350, 10), 340);
  assert.equal(arrowRotation(0, 0), 0);
});

test('arrowRotation：任一為 null 回 null', () => {
  assert.equal(arrowRotation(90, null), null);
  assert.equal(arrowRotation(null, 30), null);
  assert.equal(arrowRotation(null, null), null);
});

test('dialAngles：外圈轉到負的手機朝向，目標箭頭沿用 arrowRotation', () => {
  assert.deepEqual(dialAngles(90, 30), { ring: 330, needle: 60 });
  assert.deepEqual(dialAngles(10, 350), { ring: 10, needle: 20 });
});

test('dialAngles：任一為 null 回 null', () => {
  assert.equal(dialAngles(null, 30), null);
  assert.equal(dialAngles(90, null), null);
  assert.equal(dialAngles(null, null), null);
});

test('dialAngles：朝向 0 度時外圈是 0，不是 -0', () => {
  const r = dialAngles(0, 0);
  assert.ok(Object.is(r.ring, 0), 'ring 不可為 -0');
  assert.ok(Object.is(r.needle, 0));
});

// --- 確定走開（自動進入的答題用）---
const LEAVE_START = { count: 0, firstMs: null };

test('走開常數：至少 2 次樣本、首末相隔至少 5000 ms', () => {
  assert.equal(LEAVE_MIN_SAMPLES, 2);
  assert.equal(LEAVE_MIN_MS, 5000);
});

test('精度 5、距離 16 公尺（16-5>10）在外面；距離 14 公尺不在外面', () => {
  const far = stepLeave(LEAVE_START, fixAt(16, 5), target, settings, 1000);
  assert.deepEqual(far, { state: { count: 1, firstMs: 1000 }, left: false });
  const near = stepLeave(LEAVE_START, fixAt(14, 5), target, settings, 1000);
  assert.deepEqual(near, { state: { count: 0, firstMs: null }, left: false });
  // 已有計數時，14 公尺（不在外面）歸零
  const reset = stepLeave({ count: 1, firstMs: 500 }, fixAt(14, 5), target, settings, 1000);
  assert.deepEqual(reset.state, { count: 0, firstMs: null });
});

test('精度 30 的定位跳過：不歸零也不加數', () => {
  const mid = { count: 1, firstMs: 500 };
  const poorFar = stepLeave(mid, fixAt(200, 30), target, settings, 9000);
  assert.deepEqual(poorFar, { state: mid, left: false });
  const poorNear = stepLeave(mid, fixAt(1, 30), target, settings, 9000);
  assert.deepEqual(poorNear, { state: mid, left: false });
  // 就算已經滿足走開條件，精度差的定位也不會宣告走開
  const ready = { count: 2, firstMs: 0 };
  assert.deepEqual(stepLeave(ready, fixAt(200, 30), target, settings, 9000), { state: ready, left: false });
  // 沒有定位、精度不是數字：同樣跳過
  assert.deepEqual(stepLeave(mid, null, target, settings, 9000), { state: mid, left: false });
  const nan = { ...fixAt(200, 5), accuracy: NaN };
  assert.deepEqual(stepLeave(mid, nan, target, settings, 9000), { state: mid, left: false });
});

test('兩次在外面但只隔 3 秒 → left false；第三次在 5 秒時 → left true', () => {
  let r = stepLeave(LEAVE_START, fixAt(50, 5), target, settings, 10000);
  assert.deepEqual(r, { state: { count: 1, firstMs: 10000 }, left: false });
  r = stepLeave(r.state, fixAt(50, 5), target, settings, 13000);
  assert.deepEqual(r, { state: { count: 2, firstMs: 10000 }, left: false });
  r = stepLeave(r.state, fixAt(50, 5), target, settings, 15000);
  assert.deepEqual(r, { state: { count: 3, firstMs: 10000 }, left: true });
  // 只有一次樣本時，就算相隔再久也不算走開
  const lone = stepLeave({ count: 0, firstMs: null }, fixAt(50, 5), target, settings, 99999);
  assert.equal(lone.left, false);
});

test('中間一次回到 10 公尺內 → 歸零重算', () => {
  let r = stepLeave(LEAVE_START, fixAt(50, 5), target, settings, 0);
  r = stepLeave(r.state, fixAt(50, 5), target, settings, 3000);
  r = stepLeave(r.state, fixAt(3, 5), target, settings, 4000); // 回到 10 公尺內
  assert.deepEqual(r, { state: { count: 0, firstMs: null }, left: false });
  r = stepLeave(r.state, fixAt(50, 5), target, settings, 6000); // 重新計算，第一次在 6000
  assert.deepEqual(r.state, { count: 1, firstMs: 6000 });
  r = stepLeave(r.state, fixAt(50, 5), target, settings, 8000);
  assert.equal(r.left, false, '從重算起點才 2 秒，不算走開');
  r = stepLeave(r.state, fixAt(50, 5), target, settings, 11000);
  assert.equal(r.left, true);
});

test('leaveRecheckDelay：還沒有任何一次在外面 → 不排程', () => {
  assert.equal(leaveRecheckDelay(LEAVE_START, 1234), null);
});

test('leaveRecheckDelay：已有在外面的樣本且還沒滿 5 秒 → 排剩餘時間加一點餘裕', () => {
  assert.equal(leaveRecheckDelay({ count: 1, firstMs: 10000 }, 10000), LEAVE_MIN_MS + LEAVE_RECHECK_MARGIN_MS);
  assert.equal(leaveRecheckDelay({ count: 2, firstMs: 10000 }, 13000), 2000 + LEAVE_RECHECK_MARGIN_MS);
  // 計時器早 1 毫秒觸發（4999）：還差 1 毫秒，仍要再排一次
  assert.equal(leaveRecheckDelay({ count: 2, firstMs: 10000 }, 14999), 1 + LEAVE_RECHECK_MARGIN_MS);
});

test('leaveRecheckDelay：已滿 5 秒 → 不排程（不空轉，等下一次定位再判斷）', () => {
  assert.equal(leaveRecheckDelay({ count: 2, firstMs: 10000 }, 15000), null);
  assert.equal(leaveRecheckDelay({ count: 3, firstMs: 10000 }, 99999), null);
});
