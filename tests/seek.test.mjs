import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shouldRedraw, unwrapAngle, shouldUpdateArrow } from '../js/screens/seek.js';

test('第一次（沒畫過）一定重畫', () => {
  assert.equal(shouldRedraw(null, 'travel', null, 1000, 60), true);
});

test('模式改變一定重畫，不受節流影響', () => {
  assert.equal(shouldRedraw('travel', 'approach', 1000, 1100, 60), true);
  assert.equal(shouldRedraw('no-fix', 'travel', 1000, 1100, 60), true);
  assert.equal(shouldRedraw('near', 'arrived', 1000, 1001, 60), true);
});

test('車上模式、模式不變：未滿 travelUpdateSeconds 不重畫，滿了才畫', () => {
  assert.equal(shouldRedraw('travel', 'travel', 0, 10_000, 60), false);
  assert.equal(shouldRedraw('travel', 'travel', 0, 59_999, 60), false);
  assert.equal(shouldRedraw('travel', 'travel', 0, 60_000, 60), true);
  assert.equal(shouldRedraw('travel', 'travel', 0, 90_000, 60), true);
});

test('走近／靠近模式不節流：每次定位都更新', () => {
  assert.equal(shouldRedraw('approach', 'approach', 0, 500, 60), true);
  assert.equal(shouldRedraw('near', 'near', 0, 1, 60), true);
});

test('travelUpdateSeconds 為 0 時每次都畫', () => {
  assert.equal(shouldRedraw('travel', 'travel', 0, 1, 0), true);
});

test('unwrapAngle：第一個值（前值為 null）原樣採用', () => {
  assert.equal(unwrapAngle(null, 123), 123);
  assert.equal(unwrapAngle(undefined, 0), 0);
});

test('unwrapAngle：跨過北方連續——359 -> 1 是 +2（得 361），1 -> 359 是 -2（得 -1）', () => {
  assert.equal(unwrapAngle(359, 1), 361);
  assert.equal(unwrapAngle(1, 359), -1);
});

test('unwrapAngle：連續跨過北方多次，累積角持續連續', () => {
  let a = 350;
  for (const next of [355, 0, 5, 10]) {
    const u = unwrapAngle(a, next);
    assert.ok(Math.abs(u - a) <= 10, `${a} -> ${u}`);
    a = u;
  }
  assert.equal(a, 370);
  for (const next of [5, 355, 350]) a = unwrapAngle(a, next);
  assert.equal(a, 350);
});

test('unwrapAngle：剛好差 180 度時固定走負方向，結果穩定', () => {
  assert.equal(unwrapAngle(0, 180), -180);
  assert.equal(unwrapAngle(90, 270), -90);
});

test('unwrapAngle：很大的跳動一律取最短路徑（最多轉 180 度）', () => {
  assert.equal(unwrapAngle(10, 350), -10);
  assert.equal(unwrapAngle(0, 270), -90);
  assert.equal(unwrapAngle(0, 90), 90);
  assert.equal(unwrapAngle(720, 1), 721); // 前值已是累積角（多轉了兩圈）
  assert.equal(unwrapAngle(-720, 359), -721);
});

test('unwrapAngle：結果換算回 [0,360) 後一定等於目標角', () => {
  for (const prev of [-1000, -359, -1, 0, 1, 179.5, 359, 360, 1234.5]) {
    for (const target of [0, 1, 90, 179.9, 180, 270, 359.9]) {
      const u = unwrapAngle(prev, target);
      assert.ok(Math.abs(u - prev) <= 180, `${prev} -> ${u}`);
      const back = ((u % 360) + 360) % 360;
      assert.ok(Math.abs(back - target) < 1e-9 || Math.abs(Math.abs(back - target) - 360) < 1e-9, `${prev}/${target}/${u}`);
    }
  }
});

test('unwrapAngle：朝向變 null 後回來——呼叫端把前值重設為 null，新箭頭從目標角重新開始', () => {
  // 箭頭收起時前值被丟掉；回來時是新元素，不該從舊角度掃過去
  assert.equal(unwrapAngle(null, 200), 200);
});

test('shouldUpdateArrow：第一次一定寫；未滿 100 ms 且變化小不寫；滿 100 ms 寫；變化大立即寫', () => {
  assert.equal(shouldUpdateArrow(null, 1000, 1), true);
  assert.equal(shouldUpdateArrow(1000, 1050, 2), false);
  assert.equal(shouldUpdateArrow(1000, 1099, 29.9), false);
  assert.equal(shouldUpdateArrow(1000, 1100, 2), true);
  assert.equal(shouldUpdateArrow(1000, 1010, 30), true);
  assert.equal(shouldUpdateArrow(1000, 1010, 90), true);
});
