// 內容規則：老師審過的狀態、干擾照片分散、文字欄位齊全、卡片字數、無表情符號。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const real = JSON.parse(
  readFileSync(new URL('../data/stops.json', import.meta.url), 'utf8')
);
const chars = (s) => [...s].length;
// 常見表情符號區段：雜項符號與象形、表情、交通、補充符號、雜項符號、裝飾符號、變體選擇符、旗幟
const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{1F1E6}-\u{1F1FF}\u{FE0F}\u{2B50}\u{2B55}\u{1F004}\u{1F0CF}]/u;

test('20 個定點都是 approved（老師已審；不可是 draft 或 placeholder）', () => {
  assert.equal(real.stops.length, 20);
  for (const s of real.stops) assert.equal(s.status, 'approved', `stop ${s.id}`);
});

test('審稿完成後整份資料沒有任何 teacherNote 欄位（故事、地點、定點都沒有）', () => {
  const found = [];
  const walk = (o, where) => {
    if (Array.isArray(o)) o.forEach((v, i) => walk(v, `${where}[${i}]`));
    else if (o && typeof o === 'object') {
      for (const [k, v] of Object.entries(o)) {
        if (k === 'teacherNote') found.push(where);
        walk(v, `${where}.${k}`);
      }
    }
  };
  walk(real, 'data');
  assert.deepEqual(found, []);
  assert.ok(!readFileSync(new URL('../data/stops.json', import.meta.url), 'utf8').includes('teacherNote'));
});

test('同一張照片當干擾的次數不超過 4 次', () => {
  const uses = new Map();
  for (const s of real.stops) for (const f of s.distractors) uses.set(f, (uses.get(f) || 0) + 1);
  for (const [f, n] of uses) assert.ok(n <= 4, `${f} 當干擾 ${n} 次`);
});

test('題目、提示、故事片段非空白；卡片說明非空白且不超過 40 字；提示與卡片說明不同', () => {
  for (const s of real.stops) {
    const tag = `stop ${s.id}`;
    for (const f of ['question', 'hint', 'cardText', 'storyFragment']) {
      assert.equal(typeof s[f], 'string', `${tag} ${f}`);
      assert.ok(s[f].trim() !== '', `${tag} 的 ${f} 空白`);
    }
    assert.ok(chars(s.cardText) <= 40, `${tag} 的 cardText ${chars(s.cardText)} 字`);
    assert.notEqual(s.hint, s.cardText, `${tag} 的提示與卡片說明相同`);
  }
});

test('故事開場、結尾、五個章節非空白；兩張備用照片已標現象', () => {
  assert.ok(real.story.opening.trim() !== '');
  assert.ok(real.story.ending.trim() !== '');
  for (const site of real.sites) assert.ok(site.chapter.trim() !== '', `site ${site.id}`);
  for (const p of real.photoPool) assert.ok(p.phenomena.length > 0, p.photo);
});

test('所有文字欄位都沒有表情符號', () => {
  const texts = [real.story.opening, real.story.ending, ...real.sites.map((s) => s.chapter)];
  for (const s of real.stops) {
    texts.push(s.question, s.hint, s.cardText, s.storyFragment, s.studentName, s.topic);
  }
  for (const t of texts) assert.ok(!EMOJI.test(t), `含表情符號：${t}`);
});
