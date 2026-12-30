// Правила дневника. Запись дня — фразы; дело — фраза с направлением и очками от 1 до 3. Потолка очков нет.
import { isDate } from './logic.js';

// Ключи хранятся в записях, названия можно менять.
export const DIRS = { study: 'Учёба', art: 'Творчество', sport: 'Спорт', home: 'Дом', people: 'Люди', rest: 'Отдых' };
export const SIZE = ['', 'мелочь', 'дело', 'подвиг'];
export const MAX = 5000; // букв в записи дня

// Текст режется по точке, вопросу, восклицанию и новой строке. «1.5» и «16.12» не рвутся. br — фраза с новой строки.
export function cut(text) {
  const out = []; let end = 0;
  for (const m of text.matchAll(/\S[^\n]*?(?:[.!?…]+(?=\s|$)|(?=\n|$))/g)) {
    out.push({ t: m[0].trim(), br: out.length > 0 && text.slice(end, m.index).includes('\n') });
    end = m.index + m[0].length;
  }
  return out;
}
export const join = (parts) => parts.map((p, i) => (i ? (p.br ? '\n' : ' ') : '') + p.t).join('');

// Текст поправили: отметка остаётся на той же фразе, даже если в ней изменили пару слов.
const words = (s) => new Set(s.toLowerCase().match(/[\p{L}\d]+/gu) ?? []);
export function recut(text, old) {
  const parts = cut(text), left = old.filter((p) => p.n);
  const give = (p, k) => { if (k < 0) return; Object.assign(p, { dir: left[k].dir, n: left[k].n }); left.splice(k, 1); };
  for (const p of parts) give(p, left.findIndex((o) => o.t === p.t));
  for (const p of parts) if (!p.n) {
    const w = words(p.t);
    give(p, left.findIndex((o) => { const v = [...words(o.t)]; return v.filter((x) => w.has(x)).length * 2 > Math.max(v.length, w.size); }));
  }
  return parts;
}

// Чужому файлу не доверяем: берём только известные поля. День без фраз — удалённая запись.
export function cleanDay(e) {
  if (!e || typeof e !== 'object' || !isDate(e.date)) return null;
  let room = MAX;
  const parts = [];
  for (const p of (Array.isArray(e.parts) ? e.parts : []).slice(0, 1000)) {
    const t = typeof p?.t === 'string' ? p.t.trim().slice(0, room) : '';
    if (!t) continue;
    room -= t.length;
    const deed = Object.hasOwn(DIRS, p.dir) && [1, 2, 3].includes(p.n);
    parts.push({ t, br: p.br === true, ...(deed && { dir: p.dir, n: p.n }) });
  }
  return { date: e.date, parts, updatedAt: Number.isSafeInteger(e.updatedAt) && e.updatedAt > 0 ? e.updatedAt : 0 };
}
export const cleanDays = (list) => (Array.isArray(list) ? list : []).map(cleanDay).filter(Boolean);

// ---- Файл месяца для обмена ----
export const toFile = (days) => JSON.stringify({ app: 'sport-tracker', diary: 1, days });
export function fromFile(raw, month) {
  let d;
  try { d = JSON.parse(raw); } catch { throw new Error('Файл дневника повреждён'); }
  if (d?.app !== 'sport-tracker' || !Array.isArray(d.days)) throw new Error('Файл дневника повреждён');
  return cleanDays(d.days).filter((e) => e.date.startsWith(month));
}
export const stamp = (days) => days.map((e) => `${e.date}:${e.updatedAt}`).sort().join();

// ---- Счёт ----
export const points = (days, dir) => days.reduce((a, e) => a + e.parts.reduce((s, p) => s + (p.n && (!dir || p.dir === dir) ? p.n : 0), 0), 0);

// Круг розы всегда одного размера, меняется цена деления. Шаг круглый, колец от четырёх до шести.
export function scale(max) {
  let step = 1;
  for (const k of [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000]) { step = k; if (max / k <= 6) break; }
  return { step, rings: Math.max(4, Math.ceil(max / step)) };
}
