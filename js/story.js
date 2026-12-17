// 故事組裝：純邏輯。依進度回傳目前應顯示的故事項目。
import { isSiteComplete } from './gamemodel.js';

/**
 * 順序：開場 → 依 data.sites 順序，每個「收過寶物、或是 targetStop 所在」的地點：
 * 章節、該地點已收寶物的片段（依編號）、收齊時的 completeText（標題「地點名＋收齊」）→
 * （全部領完才有）ending。空字串（或只有空白）項目略過。
 * 沒有收過任何寶物、也沒有 targetStop 時，顯示第一個地點的章節。
 * @param {object} progress
 * @param {object} data
 * @param {object|null} [targetStop] 尋寶畫面目前的目標寶物（可為 null）
 * @returns {{title:string, text:string}[]}
 */
export function storyUpTo(progress, data, targetStop = null) {
  const { story, sites, stops } = data;
  const items = [];
  const push = (title, text) => {
    if (typeof text === 'string' && text.trim() !== '') items.push({ title, text });
  };

  const done = new Set(progress.collected);
  const shown = sites.filter(
    (site) => (targetStop && targetStop.siteId === site.id) || stops.some((s) => s.siteId === site.id && done.has(s.id)),
  );
  if (shown.length === 0 && sites.length > 0) shown.push(sites[0]);

  push('開場', story.opening);
  for (const site of shown) {
    push(site.name, site.chapter);
    const mine = stops.filter((s) => s.siteId === site.id && done.has(s.id)).sort((a, b) => a.id - b.id);
    for (const stop of mine) push(stop.studentName, stop.storyFragment);
    if (isSiteComplete(data, progress, site.id)) push(`${site.name}收齊`, site.completeText);
  }

  if (progress.collected.length >= stops.length) push('終章', story.ending);
  return items;
}
