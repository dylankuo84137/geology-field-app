import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateContent } from '../js/content.js';
import { haversineMeters } from '../js/geo.js';

const real = JSON.parse(
  readFileSync(new URL('../data/stops.json', import.meta.url), 'utf8')
);
const clone = (x) => structuredClone(x);
const hasError = (errs, re) => errs.some((e) => re.test(e));

test('真實資料通過一般驗證', () => {
  assert.deepEqual(validateContent(real), []);
});

test('stops 為空陣列 → 錯誤含「stops 至少要有 1 個」', () => {
  const d = clone(real);
  d.stops = [];
  assert.ok(hasError(validateContent(d), /stops 至少要有 1 個/));
});

test('少一個 stop（且把指向 stop-20.jpg 的干擾照片換掉）→ 沒有數量錯誤', () => {
  const d = clone(real);
  const removed = d.stops.pop();
  const replacement = d.stops.find((s) => s.photo !== removed.photo);
  for (const s of d.stops) {
    s.distractors = s.distractors.map((f) => (f === removed.photo ? replacement.photo : f));
  }
  const errs = validateContent(d);
  assert.ok(!hasError(errs, /剛好/));
  assert.ok(!hasError(errs, /至少要有/));
});

test('settings.retargetMarginMeters 缺少或不是正數 → 錯誤含「settings.retargetMarginMeters 必須是正數」', () => {
  for (const bad of [undefined, 0, -1, '8']) {
    const d = clone(real);
    if (bad === undefined) delete d.settings.retargetMarginMeters;
    else d.settings.retargetMarginMeters = bad;
    assert.ok(hasError(validateContent(d), /settings\.retargetMarginMeters 必須是正數/), String(bad));
  }
});

test('site.completeText 不是字串（例如 123）→ 錯誤含「completeText 必須是文字」；沒有這個欄位不算錯', () => {
  const d = clone(real);
  delete d.sites[0].completeText;
  assert.deepEqual(validateContent(d), []);
  d.sites[0].completeText = 123;
  assert.ok(hasError(validateContent(d), /site .* 的 completeText 必須是文字/));
  d.sites[0].completeText = '收齊了';
  assert.deepEqual(validateContent(d), []);
});

test('stops 的 id 不是 1..N 連續 → 有錯', () => {
  const d = clone(real);
  d.stops[4].id = 99;
  assert.ok(validateContent(d).length > 0);
  const d2 = clone(real);
  [d2.stops[0], d2.stops[1]] = [d2.stops[1], d2.stops[0]];
  assert.ok(validateContent(d2).length > 0);
});

test('同一地點的 stops 不連續 → 有錯', () => {
  const d = clone(real);
  // 在北關（1–8）中間夾一個界標潛點的 stop
  d.stops[3].siteId = d.stops[8].siteId;
  const errs = validateContent(d);
  assert.ok(errs.length > 0);
  assert.ok(hasError(errs, /連續/));
});

test('stop 的 siteId 不存在 → 有錯', () => {
  const d = clone(real);
  d.stops[0].siteId = 'nowhere';
  assert.ok(validateContent(d).length > 0);
});

test('distractors 長度不是 2 → 有錯', () => {
  const d = clone(real);
  d.stops[0].distractors = [d.stops[0].distractors[0]];
  assert.ok(validateContent(d).length > 0);
  const d2 = clone(real);
  d2.stops[0].distractors = [...d2.stops[0].distractors, 'stop-05.jpg'];
  assert.ok(validateContent(d2).length > 0);
});

test('distractors 含重複 → 有錯', () => {
  const d = clone(real);
  d.stops[0].distractors = ['stop-13.jpg', 'stop-13.jpg'];
  assert.ok(hasError(validateContent(d), /重複/));
});

test('distractors 含自己的照片 → 有錯', () => {
  const d = clone(real);
  d.stops[0].distractors = [d.stops[0].photo, 'stop-13.jpg'];
  assert.ok(hasError(validateContent(d), /自己/));
});

test('distractors 指到不存在的檔名 → 有錯', () => {
  const d = clone(real);
  d.stops[0].distractors = ['stop-13.jpg', 'ghost.jpg'];
  assert.ok(hasError(validateContent(d), /不存在/));
});

test('干擾照片與正確照片的 phenomena 有交集 → 有錯', () => {
  const d = clone(real);
  // stop 6 是正斷層；stop 19 也含正斷層
  const s6 = d.stops.find((s) => s.id === 6);
  const s19 = d.stops.find((s) => s.id === 19);
  assert.ok(s6.phenomena.some((p) => s19.phenomena.includes(p)));
  s6.distractors = [s19.photo, 'stop-13.jpg'];
  assert.ok(hasError(validateContent(d), /現象/));
});

test('settings 需 arriveMeters < nearHintMeters < travelModeMeters', () => {
  const d = clone(real);
  d.settings.arriveMeters = 30;
  assert.ok(validateContent(d).length > 0);
  const d2 = clone(real);
  d2.settings.travelModeMeters = d2.settings.nearHintMeters;
  assert.ok(validateContent(d2).length > 0);
});

test('status 不是合法值 → 有錯', () => {
  const d = clone(real);
  d.stops[0].status = 'done';
  assert.ok(validateContent(d).length > 0);
});

test('strict：真實資料（老師已審通過、無 teacherNote）→ 通過', () => {
  assert.deepEqual(validateContent(real, { strict: true }), []);
});

test('strict：真實資料有一站被改回 draft → 有錯（尚未 approved）', () => {
  const d = clone(real);
  d.stops[4].status = 'draft';
  const errs = validateContent(d, { strict: true });
  assert.ok(errs.length > 0);
  assert.ok(hasError(errs, /尚未 approved/));
});

test('一般驗證：stop 多出的 teacherNote 欄位不算錯', () => {
  const d = clone(real);
  d.stops[0].teacherNote = '請老師確認：測試';
  d.story.teacherNote = '測試';
  d.sites[0].teacherNote = '測試';
  assert.deepEqual(validateContent(d), []);
});

test('strict：只要有一個 placeholder 就有錯', () => {
  const d = fullyFilled();
  d.stops[7].status = 'placeholder';
  assert.ok(hasError(validateContent(d, { strict: true }), /placeholder/));
});

test('strict：任一文字欄位空白 → 有錯', () => {
  for (const field of ['question', 'hint', 'cardText', 'storyFragment']) {
    const d = fullyFilled();
    d.stops[2][field] = '  ';
    assert.ok(
      validateContent(d, { strict: true }).length > 0,
      `${field} 空白應報錯`
    );
  }
  const d = fullyFilled();
  d.story.opening = '';
  assert.ok(validateContent(d, { strict: true }).length > 0);
  const d2 = fullyFilled();
  d2.sites[1].chapter = '';
  assert.ok(validateContent(d2, { strict: true }).length > 0);
});

test('strict：全部 approved 且文字非空 → 通過', () => {
  assert.deepEqual(validateContent(fullyFilled(), { strict: true }), []);
});

test('strict：stop、地點、故事任一處還有非空白 teacherNote → 有錯，訊息說明要刪除欄位', () => {
  const cases = [
    ['stop 3', (d) => { d.stops[2].teacherNote = '請老師確認：測試'; }],
    ['site beiguan', (d) => { d.sites[0].teacherNote = '測試'; }],
    ['story', (d) => { d.story.teacherNote = '測試'; }],
  ];
  for (const [label, edit] of cases) {
    const d = fullyFilled();
    edit(d);
    const errs = validateContent(d, { strict: true });
    assert.ok(hasError(errs, /teacherNote/), `${label} 的 teacherNote 應報錯`);
    assert.ok(hasError(errs, /刪除/), `${label} 的訊息要告訴老師刪除這個欄位`);
  }
  const named = fullyFilled();
  named.stops[2].teacherNote = 'x';
  assert.ok(hasError(validateContent(named, { strict: true }), /stop 3.*teacherNote/));
});

test('strict：沒有 teacherNote 欄位 → 通過；只有空白的 teacherNote 也視為沒有', () => {
  const d = fullyFilled();
  d.stops.forEach((s) => delete s.teacherNote);
  assert.deepEqual(validateContent(d, { strict: true }), []);
  d.stops[0].teacherNote = '   ';
  assert.deepEqual(validateContent(d, { strict: true }), []);
});

test('同一地點相鄰兩站超過 travelModeMeters → 有錯，訊息點名兩個定點', () => {
  // 真實資料各站相鄰距離都在 travelModeMeters 以內（已由第一個測試涵蓋）
  const d = clone(real);
  d.stops[1].lat += 0.045; // 約 5 公里（只動 stop 2 的緯度）
  const far = haversineMeters(d.stops[0], d.stops[1]);
  assert.ok(far > d.settings.travelModeMeters);
  const errs = validateContent(d);
  assert.ok(hasError(errs, /stop 1.*stop 2/), errs.join('\n'));
  assert.ok(hasError(errs, /座標/));
  assert.ok(hasError(errs, /800/));
});

test('不同地點之間的距離不受相鄰站限制（站與站可以隔很遠）', () => {
  const d = clone(real);
  const i = d.stops.findIndex((s, k) => k > 0 && s.siteId !== d.stops[k - 1].siteId);
  for (let k = i; k < d.stops.length; k += 1) d.stops[k].lat += 0.05; // 把後面的地點整批平移約 5 公里
  const errs = validateContent(d);
  assert.ok(!hasError(errs, /座標相距/), errs.join('\n'));
});

// 以真實資料為底，自建「全部填好」的測試夾具（不改動真實檔案）
function fullyFilled() {
  const d = clone(real);
  d.story.opening = '開場故事';
  d.story.ending = '結尾故事';
  d.sites.forEach((s, i) => (s.chapter = `第 ${i + 1} 章`));
  d.photoPool.forEach((p, i) => (p.phenomena = [`干擾現象${i + 1}`]));
  d.stops.forEach((s) => {
    s.question = `找出有「${s.phenomena[0]}」的那張`;
    s.hint = '看看岩層的形狀';
    s.cardText = '一句話知識說明';
    s.storyFragment = '故事片段';
    s.status = 'approved';
    delete s.teacherNote; // 核准時老師的備註一併刪除（strict 不接受任何非空白 teacherNote）
  });
  delete d.story.teacherNote;
  d.sites.forEach((site) => delete site.teacherNote);
  return d;
}
