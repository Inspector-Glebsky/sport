// Правила счёта. Даты везде строками ГГГГ-ММ-ДД.
import { cleanDuels, cleanReps } from './duels.js';
import { cleanDays } from './diary.js';

export const RULES = {
  start: '2027-01-01',        // с этого дня дни идут в счёт
  weekMax: 3,                 // цель недели и потолок счёта за неделю
  backDays: 2,                // насколько старый день можно внести
  graceUntil: '2027-01-10',   // до этой даты можно внести любой день с начала счёта
  photoRequired: true,
};

const DAY = 86400000;
const toUTC = (d) => { const [y, m, n] = d.split('-').map(Number); return Date.UTC(y, m - 1, n); };
const fromUTC = (t) => new Date(t).toISOString().slice(0, 10);

export const isDate = (s) =>
  typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(toUTC(s)) && fromUTC(toUTC(s)) === s;

export const addDays = (d, n) => fromUTC(toUTC(d) + n * DAY);
export const weekday = (d) => (new Date(toUTC(d)).getUTCDay() + 6) % 7; // 0 — понедельник
export const weekStart = (d) => addDays(d, -weekday(d));

export function localToday(now = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

// Уникальные даты активности: удалённые, будущие и неверные записи не берём.
export function activeDates(entries, today) {
  const s = new Set();
  for (const e of entries) if (!e.deleted && isDate(e.date) && e.date <= today) s.add(e.date);
  return [...s].sort();
}

// Дни, которые идут в счёт года: первые weekMax дней каждой недели.
export function countedDates(entries, year, today, rules = RULES) {
  const perWeek = new Map();
  const out = [];
  for (const d of activeDates(entries, today)) {
    if (d < rules.start || !d.startsWith(`${year}-`)) continue;
    const w = weekStart(d);
    const n = perWeek.get(w) ?? 0;
    if (n >= rules.weekMax) continue;
    perWeek.set(w, n + 1);
    out.push(d);
  }
  return out;
}

export function summary(entries, today, rules = RULES) {
  const year = today.slice(0, 4);
  const counted = countedDates(entries, year, today, rules);
  const w = weekStart(today);
  return {
    year: counted.length,
    month: counted.filter((d) => d.startsWith(today.slice(0, 7))).length,
    week: activeDates(entries, today).filter((d) => weekStart(d) === w).length,
  };
}

// Счёт года на конец каждой недели, от первой до текущей: по нему рисуется обзор.
export function yearWeeks(mine, his, year, today, rules = RULES) {
  const A = countedDates(mine, year, today, rules), B = countedDates(his, year, today, rules);
  const first = `${year}-01-01`, end = `${year}-12-31`, out = [];
  for (let d = weekStart(first); today >= first && d <= today && d <= end; d = addDays(d, 7)) {
    const from = d < first ? first : d, to = addDays(d, 6) > end ? end : addDays(d, 6);
    out.push({ from, to, me: A.filter((x) => x <= to).length, him: B.filter((x) => x <= to).length });
  }
  return out;
}

// null — вносить можно, иначе текст причины.
export function dateProblem(date, today, rules = RULES) {
  if (!isDate(date)) return 'Укажи дату';
  if (date > today) return 'Этот день ещё не наступил';
  if (date >= addDays(today, -rules.backDays)) return null;
  if (today <= rules.graceUntil && date >= rules.start) return null;
  return `Можно внести день не старше ${rules.backDays} суток`;
}

// Дни, за которые ещё можно внести тренировку, от старых к новым.
export function openDays(today, rules = RULES) {
  const out = [];
  for (let d = today; !dateProblem(d, today, rules); d = addDays(d, -1)) out.unshift(d);
  return out;
}

const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');

// Чужому файлу не доверяем: берём только известные поля.
export function cleanEntry(e) {
  if (!e || typeof e !== 'object' || !isDate(e.date)) return null;
  return {
    date: e.date,
    note: text(e.note, 500),
    photoId: Number.isSafeInteger(e.photoId) && e.photoId > 0 ? e.photoId : 0,
    updatedAt: Number.isFinite(e.updatedAt) ? e.updatedAt : 0,
    deleted: e.deleted === true,
  };
}

export const isPhoto = (s) =>
  typeof s === 'string' && s.length < 3000000 && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(s);

export function parseBackup(raw) {
  let d;
  try { d = JSON.parse(raw); } catch { throw new Error('Это не файл приложения'); }
  if (d?.app !== 'sport-tracker' || !Array.isArray(d.entries)) throw new Error('Это не файл приложения');
  const entries = d.entries.map(cleanEntry).filter(Boolean);
  const photos = {};
  for (const [k, v] of Object.entries(d.photos ?? {})) if (isDate(k) && isPhoto(v)) photos[k] = v;
  return { name: text(d.name, 30), entries, photos, duels: cleanDuels(d.duels), reps: cleanReps(d.reps), diary: cleanDays(d.diary) };
}
