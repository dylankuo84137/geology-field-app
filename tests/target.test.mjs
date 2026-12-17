import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  remainingStops, routeNextSite, fallbackStop, pickTarget,
} from '../js/target.js';
import { haversineMeters } from '../js/geo.js';

const data = JSON.parse(
  readFileSync(new URL('../data/stops.json', import.meta.url), 'utf8')
);
const S = { ...data.settings, nearHintMeters: 10, retargetMarginMeters: 8 };
const stopOf = (id) => data.stops.find((s) => s.id === id);
const p = (collected) => ({ version: 1, collected });
const ALL = data.stops.map((s) => s.id);

// 尋寶 id 往北 northMeters 公尺、精度 acc 的定位
const at = (id, northMeters = 0, acc = 5) => {
  const s = stopOf(id);
  return { lat: s.lat + northMeters / 111194.93, lng: s.lng, accuracy: acc };
};

test('沒收任何寶物、站在尋寶 7 上 → 目標 7（不是 1）', () => {
  assert.equal(pickTarget(data, p([]), at(7), null, S).id, 7);
});

test('黏著：上次目標 3、站在 3 往北 2 公尺 → 仍是 3', () => {
  assert.equal(pickTarget(data, p([]), at(3, 2), 3, S).id, 3);
});

test('黏著：站在 3 與 4 之間、新的最近寶物沒比上次目標近超過 8 公尺 → 不換；超過才換', () => {
  // 3 在 4 南方約 11 公尺。3 往北 5.5 公尺：到 3 約 5.5、到 4 約 5.4（都不在 5 公尺內）
  const mid = at(3, 5.5);
  assert.ok(haversineMeters(mid, stopOf(3)) > S.arriveMeters);
  assert.ok(haversineMeters(mid, stopOf(4)) > S.arriveMeters);
  assert.equal(pickTarget(data, p([]), mid, null, S).id, 4); // 沒有黏著時 4 比較近
  assert.equal(pickTarget(data, p([]), mid, 3, S).id, 3); // 黏著 3
  // 4 往北 9 公尺：到 4 約 9、到 3 約 19.5，差 10 以上 > 8 → 換成 4
  assert.equal(pickTarget(data, p([]), at(4, 9), 3, S).id, 4);
});

test('走到尋寶 4 上（5 公尺內）→ 換成 4，不受黏著影響', () => {
  assert.equal(pickTarget(data, p([]), at(4), 3, S).id, 4);
});

test('精度 30 公尺的定位落在尋寶 4 上、上次目標 3 → 仍是 3', () => {
  assert.equal(pickTarget(data, p([]), at(4, 0, 30), 3, S).id, 3);
});

test('精度不是有限數字的定位也算精度差 → 沿用上次目標', () => {
  for (const acc of [NaN, undefined, null, Infinity]) {
    const fix = { ...at(4), accuracy: acc };
    assert.equal(pickTarget(data, p([]), fix, 3, S).id, 3, String(acc));
  }
});

test('精度差但上次目標已收（或沒有）→ 照一般規則挑最近的', () => {
  assert.equal(pickTarget(data, p([3]), at(4, 0, 30), 3, S).id, 4);
  assert.equal(pickTarget(data, p([]), at(4, 0, 30), null, S).id, 4);
});

test('精度差時即使另一個寶物近得多，仍沿用上次目標（尋寶 1、7 相距約 10 公尺）', () => {
  assert.equal(pickTarget(data, p([]), at(7, 0, 40), 1, S).id, 1);
});

test('已收的寶物不會被選；收過 3 後站在 3 上 → 最近的 4', () => {
  assert.equal(pickTarget(data, p([3]), at(3), 3, S).id, 4);
});

test('車上：北關剩 5、6 沒收、人在北關與界標中間 → 目標在界標（9–12 之一）', () => {
  const progress = p([1, 2, 3, 4, 7, 8]);
  const a = stopOf(5);
  const b = stopOf(9);
  const mid = { lat: (a.lat + b.lat) / 2, lng: (a.lng + b.lng) / 2, accuracy: 5 };
  for (const s of remainingStops(data, progress)) {
    assert.ok(haversineMeters(mid, s) >= S.travelModeMeters,
      `中點離尋寶 ${s.id} 應 >= ${S.travelModeMeters} 公尺`);
  }
  const t = pickTarget(data, progress, mid, 5, S);
  assert.ok([9, 10, 11, 12].includes(t.id), `實際 ${t.id}`);
});

test('車上：後面都收完、只剩北關 5 → 指向 5', () => {
  const progress = p(ALL.filter((id) => id !== 5));
  const far = { lat: 25.1, lng: 121.92, accuracy: 5 }; // 龍洞一帶
  assert.ok(haversineMeters(far, stopOf(5)) >= S.travelModeMeters);
  assert.equal(pickTarget(data, progress, far, null, S).id, 5);
});

// 尋寶 1 南方 3000 公尺：離所有寶物都 >= 800 公尺（車上），下一站是北關，北關裡離它最近的是 1
function farSouthOfStop1() {
  const fix = at(1, -3000);
  for (const s of remainingStops(data, p([]))) {
    assert.ok(haversineMeters(fix, s) >= S.travelModeMeters,
      `離尋寶 ${s.id} 應 >= ${S.travelModeMeters} 公尺`);
  }
  return fix;
}

test('車上：上一個目標就在下一站裡 → 沿用，不換成離定位最近的', () => {
  const fix = farSouthOfStop1();
  assert.equal(pickTarget(data, p([]), fix, null, S).id, 1); // 對照：沒有上一個目標時是最近的 1
  assert.equal(pickTarget(data, p([]), fix, 2, S).id, 2);
  assert.equal(pickTarget(data, p([]), fix, 8, S).id, 8);
});

test('車上：上一個目標不在下一站 → 換成下一站最近的', () => {
  assert.equal(pickTarget(data, p([]), farSouthOfStop1(), 9, S).id, 1);
});

test('車上：上一個目標已收 → 不會被選，換成下一站最近的', () => {
  const fix = farSouthOfStop1();
  const progress = p([2]);
  const t = pickTarget(data, progress, fix, 2, S);
  assert.notEqual(t.id, 2);
  assert.equal(t.siteId, routeNextSite(data, progress, fix).id);
});

test('沒有定位：上次目標還沒收 → 沿用；上次目標已收、最後收的是北關 1 → 北關剩下 id 最小的 2', () => {
  assert.equal(pickTarget(data, p([]), null, 5, S).id, 5);
  assert.equal(pickTarget(data, p([3, 1]), null, 5, S).id, 5);
  assert.equal(pickTarget(data, p([3, 1]), null, 3, S).id, 2);
});

test('沒有定位：最後收的寶物所在站已收齊 → 路線下一站裡 id 最小的', () => {
  const progress = p([1, 2, 3, 4, 5, 6, 8, 7]);
  assert.equal(pickTarget(data, progress, null, 7, S).id, 9);
});

test('沒有定位、還沒收任何寶物 → 尋寶 1', () => {
  assert.equal(pickTarget(data, p([]), null, null, S).id, 1);
});

test('全部收完 → null', () => {
  assert.equal(pickTarget(data, p(ALL), at(1), 1, S), null);
  assert.equal(pickTarget(data, p(ALL), null, null, S), null);
});

test('remainingStops：依 data.stops 順序、不含已收', () => {
  assert.deepEqual(remainingStops(data, p([2, 1])).map((s) => s.id), ALL.slice(2));
  assert.equal(remainingStops(data, p(ALL)).length, 0);
});

test('routeNextSite：還沒出發 → 第一站；最遠到過的站之後第一個有寶物的站', () => {
  assert.equal(routeNextSite(data, p([]), null).id, 'beiguan');
  // 北關收了一個 → 最遠到過北關，下一站是界標（北關剩下的是漏網之魚）
  assert.equal(routeNextSite(data, p([1]), null).id, 'jiebiao');
  // 界標收了一個 → 最遠到過界標，下一站萊萊（北關還有漏網之魚也不管）
  assert.equal(routeNextSite(data, p([9]), null).id, 'laila');
  // 萊萊收齊、最遠到過萊萊 → 卯澳
  assert.equal(routeNextSite(data, p([13, 14, 15]), null).id, 'maoao');
});

test('routeNextSite：後面都收完 → 剩下有寶物的站裡離定位最近的；沒定位取路線最前面', () => {
  const progress = p(ALL.filter((id) => id !== 5 && id !== 9));
  const nearJiebiao = at(10);
  assert.equal(routeNextSite(data, progress, nearJiebiao).id, 'jiebiao');
  assert.equal(routeNextSite(data, progress, at(6)).id, 'beiguan');
  assert.equal(routeNextSite(data, progress, null).id, 'beiguan');
});

test('routeNextSite：全部收完 → null', () => {
  assert.equal(routeNextSite(data, p(ALL), at(1)), null);
});

test('fallbackStop：全部收完 → null', () => {
  assert.equal(fallbackStop(data, p(ALL)), null);
});
