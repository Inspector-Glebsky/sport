import { cleanDuel } from './duels.js';
import { cleanDay } from './diary.js';
// Хранилище в телефоне. entries и photos — мои, friend — последний файл друга.
const open = new Promise((ok, fail) => {
  const r = indexedDB.open('sport-tracker', 1);
  r.onupgradeneeded = () => {
    r.result.createObjectStore('entries', { keyPath: 'date' });
    r.result.createObjectStore('photos');
    r.result.createObjectStore('friendPhotos');
    r.result.createObjectStore('meta');
  };
  r.onsuccess = () => ok(r.result);
  r.onerror = () => fail(r.error);
});

async function tx(stores, mode, fn) {
  const db = await open;
  return new Promise((ok, fail) => {
    const t = db.transaction(stores, mode);
    const req = fn(t);
    t.oncomplete = () => ok(req?.result);
    t.onerror = t.onabort = () => fail(t.error);
  });
}

export const entries = () => tx(['entries'], 'readonly', (t) => t.objectStore('entries').getAll());
export const photo = (date, who = 'me') => {
  const s = who === 'me' ? 'photos' : 'friendPhotos';
  return tx([s], 'readonly', (t) => t.objectStore(s).get(date));
};
export const meta = (key) => tx(['meta'], 'readonly', (t) => t.objectStore('meta').get(key));
export const setMeta = (key, v) => tx(['meta'], 'readwrite', (t) => { t.objectStore('meta').put(v, key); });

export const save = (entry, img) => tx(['entries', 'photos'], 'readwrite', (t) => {
  t.objectStore('entries').put(entry);
  if (img) t.objectStore('photos').put(img, entry.date);
});

// Запись остаётся с пометкой: иначе будущая синхронизация вернёт удалённое.
export const remove = (date) => tx(['entries', 'photos'], 'readwrite', (t) => {
  t.objectStore('entries').put({ date, note: '', updatedAt: Date.now(), deleted: true });
  t.objectStore('photos').delete(date);
});

// Восстановление: удалённый день возвращается, иначе из двух записей остаётся более новая.
export async function restore(data) {
  const mine = new Map((await entries()).map((e) => [e.date, e]));
  let n = 0;
  await tx(['entries', 'photos'], 'readwrite', (t) => {
    for (const e of data.entries) {
      const old = mine.get(e.date);
      const back = old?.deleted && !e.deleted;
      if (old && !back && old.updatedAt > e.updatedAt) continue;
      if (!e.deleted && (!old || back || old.updatedAt < e.updatedAt)) n++;
      t.objectStore('entries').put(back ? { ...e, updatedAt: Date.now() } : e);
      if (e.deleted) t.objectStore('photos').delete(e.date);
      else if (data.photos[e.date]) t.objectStore('photos').put(data.photos[e.date], e.date);
    }
  });
  return n;
}

// Записи из репозитория: побеждает более новая. Если снимок сменился, старый убираем.
export const merge = (list) => tx(['entries', 'photos'], 'readwrite', (t) => {
  const store = t.objectStore('entries');
  store.getAll().onsuccess = (ev) => {
    const mine = new Map(ev.target.result.map((e) => [e.date, e]));
    for (const e of list) {
      const old = mine.get(e.date);
      if (old && old.updatedAt >= e.updatedAt) continue;
      store.put(e);
      if (e.deleted || (old && (old.photoId ?? 0) !== e.photoId)) t.objectStore('photos').delete(e.date);
    }
  };
});

// Пока снимок качался, день могли изменить: тогда скачанное не нужно.
export const addPhoto = (date, photoId, img) => tx(['entries', 'photos'], 'readwrite', (t) => {
  t.objectStore('entries').get(date).onsuccess = (ev) => {
    const e = ev.target.result;
    if (e && !e.deleted && (e.photoId ?? 0) === photoId) t.objectStore('photos').put(img, date);
  };
});

export const setFriendEntries = (data, dropPhotos) => tx(['meta', 'friendPhotos'], 'readwrite', (t) => {
  t.objectStore('meta').put({ name: data.name, entries: data.entries, duels: data.duels, reps: data.reps, loadedAt: Date.now() }, 'friend');
  for (const d of dropPhotos) t.objectStore('friendPhotos').delete(d);
});
export const addFriendPhoto = (date, img) => tx(['friendPhotos'], 'readwrite', (t) => { t.objectStore('friendPhotos').put(img, date); });

export const allPhotos = async () => {
  const [keys, vals] = await Promise.all([
    tx(['photos'], 'readonly', (t) => t.objectStore('photos').getAllKeys()),
    tx(['photos'], 'readonly', (t) => t.objectStore('photos').getAll()),
  ]);
  return Object.fromEntries(keys.map((k, i) => [k, vals[i]]));
};

// ---- Битвы: мои половины одним списком ----
const editDuels = (fn) => tx(['meta'], 'readwrite', (t) => {
  const s = t.objectStore('meta');
  s.get('duels').onsuccess = (ev) => { const map = new Map((ev.target.result ?? []).map((d) => [d.id, d])); fn(map); s.put([...map.values()], 'duels'); };
});
export const duels = async () => (await meta('duels')) ?? [];
export const putDuel = (id, change) => editDuels((map) => { map.set(id, cleanDuel({ ...map.get(id), ...change(map.get(id)), id, updatedAt: Date.now() })); });
export const mergeDuels = (list) => editDuels((map) => { for (const d of list) if (!(map.get(d.id)?.updatedAt >= d.updatedAt)) map.set(d.id, d); });

// ---- Подходы из прежнего «Рейтинга»: не показываем, но храним и синхронизируем ----
const editReps = (fn) => tx(['meta'], 'readwrite', (t) => {
  const s = t.objectStore('meta');
  s.get('reps').onsuccess = (ev) => { const map = new Map((ev.target.result ?? []).map((r) => [r.at, r])); fn(map); s.put([...map.values()].sort((a, b) => a.at - b.at), 'reps'); };
});
export const reps = async () => (await meta('reps')) ?? [];
export const mergeReps = (list) => editReps((map) => { for (const r of list) if (!(map.get(r.at)?.updatedAt >= r.updatedAt)) map.set(r.at, r); });

// ---- Дневник: каждый месяц отдельно, чтобы не пересылать весь год из-за одной фразы ----
const MINE = 'diary-', HIS = 'friendDiary-';
const editMonth = (month, fn) => tx(['meta'], 'readwrite', (t) => {
  const s = t.objectStore('meta');
  s.get(MINE + month).onsuccess = (ev) => { const map = new Map((ev.target.result ?? []).map((e) => [e.date, e])); fn(map); s.put([...map.values()].sort((a, b) => a.date.localeCompare(b.date)), MINE + month); };
});
export const diaryMonth = async (month, who = 'me') => (await meta((who === 'me' ? MINE : HIS) + month)) ?? [];
// Месяцы, в которых есть записи; both — считая записи друга.
export async function diaryMonths(both = false) {
  const keys = await tx(['meta'], 'readonly', (t) => t.objectStore('meta').getAllKeys());
  return [...new Set(keys.map(String).filter((k) => k.startsWith(MINE) || (both && k.startsWith(HIS))).map((k) => k.slice(-7)))].sort();
}
// Записи с from по to, от старых к новым. Удалённые не попадают.
export async function diary(from, to, who = 'me') {
  const months = (await diaryMonths(true)).filter((m) => m >= from.slice(0, 7) && m <= to.slice(0, 7));
  return (await Promise.all(months.map((m) => diaryMonth(m, who)))).flat().filter((e) => e.date >= from && e.date <= to && e.parts.length);
}
export const allDays = async () => (await Promise.all((await diaryMonths()).map((m) => diaryMonth(m)))).flat();
export const putDay = (date, parts) => editMonth(date.slice(0, 7), (map) => { map.set(date, cleanDay({ date, parts, updatedAt: Math.max(Date.now(), (map.get(date)?.updatedAt ?? 0) + 1) })); });
export async function mergeDays(list) {
  for (const m of new Set(list.map((e) => e.date.slice(0, 7)))) await editMonth(m, (map) => { for (const e of list) if (e.date.startsWith(m) && !(map.get(e.date)?.updatedAt >= e.updatedAt)) map.set(e.date, e); });
}
export const setFriendMonth = (month, days) => setMeta(HIS + month, [...days].sort((a, b) => a.date.localeCompare(b.date)));
