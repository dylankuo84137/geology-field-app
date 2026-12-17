// 內容驗證：純邏輯、無 DOM、無 Node 專用 API，瀏覽器與 node --test 皆可載入。
// validateContent(data, { strict }) 回傳錯誤訊息陣列；空陣列代表通過。

import { haversineMeters } from './geo.js';

export const STATUSES = ['placeholder', 'draft', 'approved'];

const isBlank = (v) => typeof v !== 'string' || v.trim() === '';

export function validateContent(data, opts = {}) {
  const strict = Boolean(opts.strict);
  const errors = [];
  if (!data || typeof data !== 'object') {
    return ['內容不是物件'];
  }
  const { settings, story, sites, photoPool, stops } = data;

  // --- settings ---
  const keys = ['arriveMeters', 'nearHintMeters', 'travelModeMeters',
    'poorAccuracyMeters', 'travelUpdateSeconds', 'retargetMarginMeters'];
  if (!settings || typeof settings !== 'object') {
    errors.push('缺少 settings');
  } else {
    for (const k of keys) {
      if (typeof settings[k] !== 'number' || !(settings[k] > 0)) {
        errors.push(`settings.${k} 必須是正數`);
      }
    }
    const { arriveMeters: a, nearHintMeters: n, travelModeMeters: t } = settings;
    if (![a, n, t].every((x) => typeof x === 'number') || !(a < n && n < t)) {
      errors.push('settings 必須滿足 arriveMeters < nearHintMeters < travelModeMeters');
    }
  }

  // --- sites ---
  const siteIds = [];
  if (!Array.isArray(sites) || sites.length === 0) {
    errors.push('sites 必須是非空陣列');
  } else {
    for (const s of sites) {
      if (!s || isBlank(s.id)) errors.push('site 缺少 id');
      else if (siteIds.includes(s.id)) errors.push(`site id 重複：${s.id}`);
      else siteIds.push(s.id);
      if (!s || isBlank(s.name)) errors.push(`site ${s && s.id} 缺少 name`);
      if (s && s.completeText !== undefined && typeof s.completeText !== 'string') {
        errors.push(`site ${s.id} 的 completeText 必須是文字`);
      }
    }
  }

  // --- photoPool ---
  const pool = Array.isArray(photoPool) ? photoPool : [];
  if (!Array.isArray(photoPool)) errors.push('photoPool 必須是陣列');
  const poolPhenomena = new Map();
  for (const p of pool) {
    if (!p || isBlank(p.photo)) {
      errors.push('photoPool 項目缺少 photo');
      continue;
    }
    if (!Array.isArray(p.phenomena)) errors.push(`photoPool ${p.photo} 的 phenomena 必須是陣列`);
    poolPhenomena.set(p.photo, Array.isArray(p.phenomena) ? p.phenomena : []);
  }

  // --- stops ---
  if (!Array.isArray(stops)) {
    errors.push('stops 必須是陣列');
    return errors;
  }
  if (stops.length < 1) {
    errors.push('stops 至少要有 1 個');
  }
  stops.forEach((s, i) => {
    if (!s || s.id !== i + 1) {
      errors.push(`stops[${i}] 的 id 應為 ${i + 1}（必須是 1 到 ${stops.length} 連續），實際為 ${s && s.id}`);
    }
  });

  // 同一地點的 stops 必須連續，且地點順序要與 sites 陣列順序一致
  const seenSites = [];
  let prevSite = null;
  for (const s of stops) {
    if (!s) continue;
    if (!siteIds.includes(s.siteId)) {
      errors.push(`stop ${s.id} 的 siteId 不存在：${s.siteId}`);
    }
    if (s.siteId !== prevSite) {
      if (seenSites.includes(s.siteId)) {
        errors.push(`地點 ${s.siteId} 的定點不連續（stop ${s.id} 又回到該地點）`);
      } else {
        seenSites.push(s.siteId);
      }
      prevSite = s.siteId;
    }
  }
  const orderedSeen = seenSites.filter((id) => siteIds.includes(id));
  const expectedOrder = siteIds.filter((id) => orderedSeen.includes(id));
  if (orderedSeen.join('|') !== expectedOrder.join('|')) {
    errors.push('stops 的地點順序必須與 sites 陣列順序一致');
  }

  // 同一地點相鄰兩站不能離得比「車上模式」門檻還遠：車上模式沒有手動按鈕，
  // 座標打錯一個數字，全班就會卡在那一站出不來。
  const travelMax = settings && typeof settings === 'object' ? settings.travelModeMeters : undefined;
  if (typeof travelMax === 'number' && travelMax > 0) {
    const okCoord = (s) => s && typeof s.lat === 'number' && typeof s.lng === 'number';
    for (let i = 1; i < stops.length; i += 1) {
      const a = stops[i - 1];
      const b = stops[i];
      if (!okCoord(a) || !okCoord(b) || a.siteId !== b.siteId) continue;
      const meters = haversineMeters(a, b);
      if (meters > travelMax) {
        errors.push(`stop ${a.id} 與 stop ${b.id} 在同一個地點，但座標相距約 ${Math.round(meters)} 公尺，`
          + `超過 ${travelMax} 公尺（車上模式沒有手動按鈕）：請檢查這兩站的座標是不是打錯了`);
      }
    }
  }

  // 照片檔名總表：stops 的正確照片 + photoPool
  const phenomenaByPhoto = new Map(poolPhenomena);
  for (const s of stops) {
    if (s && typeof s.photo === 'string') {
      phenomenaByPhoto.set(s.photo, Array.isArray(s.phenomena) ? s.phenomena : []);
    }
  }

  for (const s of stops) {
    if (!s) continue;
    const tag = `stop ${s.id}`;
    if (typeof s.lat !== 'number' || s.lat < -90 || s.lat > 90) errors.push(`${tag} 的 lat 不合法`);
    if (typeof s.lng !== 'number' || s.lng < -180 || s.lng > 180) errors.push(`${tag} 的 lng 不合法`);
    if (isBlank(s.photo)) errors.push(`${tag} 缺少 photo`);
    if (!Array.isArray(s.phenomena)) errors.push(`${tag} 的 phenomena 必須是陣列`);
    if (!STATUSES.includes(s.status)) {
      errors.push(`${tag} 的 status 必須是 ${STATUSES.join(' | ')}，實際為 ${s.status}`);
    }

    const d = s.distractors;
    if (!Array.isArray(d) || d.length !== 2) {
      errors.push(`${tag} 的 distractors 必須剛好 2 張`);
      continue;
    }
    if (d[0] === d[1]) errors.push(`${tag} 的 distractors 有重複`);
    const correct = Array.isArray(s.phenomena) ? s.phenomena : [];
    for (const f of d) {
      if (f === s.photo) {
        errors.push(`${tag} 的 distractors 含自己的照片 ${f}`);
        continue;
      }
      if (!phenomenaByPhoto.has(f)) {
        errors.push(`${tag} 的 distractors 指到不存在的照片 ${f}`);
        continue;
      }
      const shared = phenomenaByPhoto.get(f).filter((p) => correct.includes(p));
      if (shared.length > 0) {
        errors.push(`${tag} 的干擾照片 ${f} 與正確照片有相同現象：${shared.join('、')}`);
      }
    }
  }

  // --- strict：可發布檢查 ---
  if (strict) {
    const need = (v, label) => {
      if (isBlank(v)) errors.push(`${label} 不可空白`);
    };
    // 老師的備註（teacherNote）不能留在要發布的資料裡：請把整個欄位刪掉（只剩空白的欄位這裡放行，但發布前的 grep 檢查仍會抓到，所以請直接刪除）
    const noNote = (obj, label) => {
      if (obj && typeof obj === 'object' && !isBlank(obj.teacherNote)) {
        errors.push(`${label} 還有 teacherNote：請刪除這個欄位後再發布`);
      }
    };
    noNote(story, 'story');
    (Array.isArray(sites) ? sites : []).forEach((s) => noNote(s, `site ${s && s.id}`));
    for (const s of stops) noNote(s, `stop ${s && s.id}`);
    need(story && story.opening, 'story.opening');
    need(story && story.ending, 'story.ending');
    (Array.isArray(sites) ? sites : []).forEach((s) => {
      need(s && s.chapter, `site ${s && s.id} 的 chapter`);
    });
    pool.forEach((p) => {
      if (p && (!Array.isArray(p.phenomena) || p.phenomena.length === 0)) {
        errors.push(`photoPool ${p.photo} 的 phenomena 不可空白`);
      }
    });
    for (const s of stops) {
      if (!s) continue;
      const tag = `stop ${s.id}`;
      if (s.status === 'placeholder') errors.push(`${tag} 仍是 placeholder`);
      else if (s.status !== 'approved') errors.push(`${tag} 尚未 approved（目前 ${s.status}）`);
      need(s.studentName, `${tag} 的 studentName`);
      need(s.topic, `${tag} 的 topic`);
      need(s.question, `${tag} 的 question`);
      need(s.hint, `${tag} 的 hint`);
      need(s.cardText, `${tag} 的 cardText`);
      need(s.storyFragment, `${tag} 的 storyFragment`);
      if (!Array.isArray(s.phenomena) || s.phenomena.length === 0) {
        errors.push(`${tag} 的 phenomena 不可空白`);
      }
    }
  }

  return errors;
}
