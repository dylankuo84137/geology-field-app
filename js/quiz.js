// 三選一照片題：純邏輯，rng 可注入以利測試。

/** @typedef {{photo:string, correct:boolean}} Option */

/**
 * 正確照片 + distractors 兩張，以 Fisher-Yates 洗牌。不改動 stop。
 * @param {{photo:string, distractors:string[]}} stop
 * @param {() => number} [rng] 回傳 [0,1)
 * @returns {Option[]}
 */
export function buildOptions(stop, rng = Math.random) {
  const opts = [
    { photo: stop.photo, correct: true },
    ...stop.distractors.map((photo) => ({ photo, correct: false })),
  ];
  for (let i = opts.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [opts[i], opts[j]] = [opts[j], opts[i]];
  }
  return opts;
}

export function isCorrect(stop, photo) {
  return photo === stop.photo;
}

/**
 * 資料裡的照片檔名 -> 本站相對路徑 'images/<檔名>'。
 * 只接受單純的檔名；含 '/'、'\\'、':'（路徑、網址、磁碟代號）、以 '.' 開頭、或不是字串的一律回 null，
 * 避免資料內容讓畫面去載入站外或上層的檔案。
 * @returns {string|null}
 */
export function imageSrc(file) {
  if (typeof file !== 'string' || file === '' || /[/\\:]/.test(file) || file.startsWith('.')) return null;
  return `images/${file}`;
}
