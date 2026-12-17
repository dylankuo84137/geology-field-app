// 色票對比檢查：從 css/app.css 的 :root 變數讀色，用 WCAG 相對亮度算比值。
// 一般文字 >= 4.5；大字（>= 18.66px 粗體或 >= 24px）與元件邊界 >= 3。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../css/app.css', import.meta.url), 'utf8');
const root = css.match(/:root\s*\{([^}]*)\}/);
const vars = {};
if (root) {
  for (const m of root[1].matchAll(/--([a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{6})\s*;/g)) vars[m[1]] = m[2];
}

const lum = (hex) => {
  const ch = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
};
const ratio = (a, b) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const v = (name) => {
  assert.ok(vars[name], `css/app.css 的 :root 缺少 --${name}`);
  return vars[name];
};

const PAIRS = [
  // [說明, 前景, 背景, 下限]
  ['墨 on 羊皮紙', 'ink', 'parch', 4.5],
  ['墨 on 羊皮紙（深）', 'ink', 'parch-2', 4.5],
  ['白 on 海', 'white', 'sea', 4.5],
  ['白 on 海（淺）', 'white', 'sea-2', 4.5],
  ['羊皮紙 on 海', 'parch', 'sea', 4.5],
  ['羊皮紙 on 海（淺）', 'parch', 'sea-2', 4.5],
  ['黃銅 on 海', 'brass', 'sea', 4.5],
  ['黃銅 on 海（淺）', 'brass', 'sea-2', 4.5],
  ['海沫 on 海', 'foam', 'sea', 4.5],
  ['海沫 on 海（淺）', 'foam', 'sea-2', 4.5],
  ['墨 on 黃銅', 'ink', 'brass', 4.5],
  ['白 on 熔岩（按鈕是 >= 18.66px 粗體，屬大字）', 'white', 'lava', 3],
  ['熔岩 on 海（大字或邊框）', 'lava', 'sea', 3],
  ['霧藍（次要字）on 海', 'mist', 'sea', 4.5],
  ['霧藍（次要字）on 海（淺）', 'mist', 'sea-2', 4.5],
  ['淡墨（次要字）on 羊皮紙', 'ink-soft', 'parch', 4.5],
  ['淡墨（次要字）on 羊皮紙（深）', 'ink-soft', 'parch-2', 4.5],
  ['熔岩墨（警示字）on 羊皮紙', 'lava-ink', 'parch', 4.5],
  ['綠墨（成功字）on 羊皮紙', 'ok-ink', 'parch', 4.5],
  ['淺熔岩（危險鈕字）on 海', 'lava-soft', 'sea', 4.5],
];

for (const [label, fg, bg, min] of PAIRS) {
  test(`對比：${label} >= ${min}`, () => {
    const r = ratio(v(fg), v(bg));
    assert.ok(r >= min, `${fg} ${v(fg)} on ${bg} ${v(bg)} = ${r.toFixed(2)}，需要 >= ${min}`);
  });
}

test('地點色變數齊全，且在海藍綠底上都 >= 3（顏色之外另有文字或編號）', () => {
  const expected = { beiguan: '#e3a92f', jiebiao: '#e8603a', laila: '#5fd6b3', maoao: '#8fb8ff', longdong: '#d9a3ff' };
  for (const [id, hex] of Object.entries(expected)) {
    assert.equal(v(`site-${id}`).toLowerCase(), hex);
    assert.ok(ratio(hex, v('sea')) >= 3, `${id} on sea`);
  }
});

test('墨色字在各地點色上 >= 3（背包計數膠囊是 >= 18.66px 粗體，屬大字）', () => {
  for (const id of ['beiguan', 'jiebiao', 'laila', 'maoao', 'longdong']) {
    const r = ratio(v('ink'), v(`site-${id}`));
    assert.ok(r >= 3, `ink on site-${id} = ${r.toFixed(2)}`);
  }
});

test('地點色底上的文字（背包計數 .group-count）字級 >= 18.66px 並且粗體', () => {
  const screens = readFileSync(new URL('../css/screens.css', import.meta.url), 'utf8');
  const rule = screens.match(/\.group-count\s*\{([^}]*)\}/);
  assert.ok(rule, '找不到 .group-count 的樣式');
  const size = rule[1].match(/font-size:\s*([\d.]+)rem/);
  assert.ok(size, '.group-count 需要明確的 font-size（rem）');
  assert.ok(parseFloat(size[1]) * 16 >= 18.66, `字級 ${parseFloat(size[1]) * 16}px 小於 18.66px，墨色字在界標橘紅上達不到 4.5`);
  assert.match(rule[1], /font-weight:\s*(7|8|9)00/);
});
