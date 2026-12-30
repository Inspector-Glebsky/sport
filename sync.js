// Синхронизация через приватный репозиторий GitHub.
// У каждого своя папка (a или b): data.json и photos/ДАТА-НОМЕР.jpg. Чужую папку только читаем.
import * as db from './db.js';
import { parseBackup } from './logic.js';

const API = 'https://api.github.com/repos/';
const REPO = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/;
const TOKEN = /^[A-Za-z0-9_]{20,255}$/;

const toB64 = (s) => { let r = ''; for (const b of new TextEncoder().encode(s)) r += String.fromCharCode(b); return btoa(r); };
const fromB64 = (s) => new TextDecoder().decode(Uint8Array.from(atob(s), (c) => c.charCodeAt(0)));

// ---- Код подключения ----
export const makeCode = (cfg) => `sport1.${toB64(JSON.stringify(cfg)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
export function readCode(code) {
  let c;
  try { c = JSON.parse(fromB64(code.replace(/\s+/g, '').replace(/^sport1\./, '').replace(/-/g, '+').replace(/_/g, '/'))); } catch { throw new Error('Код не подходит. Скопируй его целиком'); }
  return checkCfg(c);
}
function checkCfg(c) {
  if (!REPO.test(c?.repo ?? '')) throw new Error('Репозиторий нужен в виде имя/репозиторий');
  if (!TOKEN.test(c.token ?? '')) throw new Error('Ключ выглядит неверно. Скопируй его целиком');
  if (c.role !== 'a' && c.role !== 'b') throw new Error('Код не подходит. Скопируй его целиком');
  return { repo: c.repo, token: c.token, role: c.role };
}

// ---- Запросы ----
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
export class Offline extends Error {}

async function call(cfg, path, { method = 'GET', body, raw } = {}) {
  let r;
  try {
    r = await fetch(API + cfg.repo + path, {
      method, cache: 'no-store', signal: AbortSignal.timeout(40000),
      headers: { Authorization: `Bearer ${cfg.token}`, Accept: `application/vnd.github.${raw ? 'raw+' : ''}json` },
      body: body && JSON.stringify(body),
    });
  } catch { throw new Offline('Нет связи с GitHub'); }
  if (r.ok) return raw ? r.arrayBuffer() : r.json();
  if (r.status === 401) throw new HttpError(401, 'Ключ не подходит или у него вышел срок');
  if (r.status === 403) throw new HttpError(403, 'GitHub отказал: у ключа нет прав или слишком много запросов');
  if (r.status === 404) throw new HttpError(404, 'Репозиторий не найден или ключу он недоступен');
  throw new HttpError(r.status, `Ошибка GitHub (${r.status})`);
}
const orNull = (p) => p.catch((e) => { if (e.status === 404) return null; throw e; });
const file = (cfg, path) => orNull(call(cfg, `/contents/${path}`));
const put = (cfg, path, content, sha) => call(cfg, `/contents/${path}`, { method: 'PUT', body: { message: `sync ${path}`, content, ...(sha && { sha }) } });

async function photoFrom(cfg, path) {
  const buf = await call(cfg, `/contents/${path}`, { raw: true });
  return new Promise((ok, fail) => {
    const r = new FileReader();
    r.onload = () => ok(r.result); r.onerror = () => fail(r.error);
    r.readAsDataURL(new Blob([buf], { type: 'image/jpeg' }));
  });
}

export async function connect(input) {
  const cfg = checkCfg(input);
  await check(cfg);
  await db.setMeta('sync', cfg);
}
export async function check(input) {
  const cfg = checkCfg(input);
  const repo = await call(cfg, '');
  if (repo.private !== true) throw new Error('Репозиторий открытый, фото увидят все. Сделай его приватным');
}

// ---- Обмен ----
const photoName = (e) => `${e.date}-${e.photoId ?? 0}.jpg`;
const dataOf = (name, entries, duels, reps) => JSON.stringify({ app: 'sport-tracker', version: 1, name, entries, duels, reps });

async function once(cfg) {
  const mineDir = cfg.role;
  const friendDir = cfg.role === 'a' ? 'b' : 'a';

  // 1. Забрать свои записи: после переустановки они вернутся сами.
  const remote = await file(cfg, `${mineDir}/data.json`);
  const remoteText = remote && fromB64(remote.content.replace(/\s/g, ''));
  if (remote) {
    const d = parseBackup(remoteText);
    await db.merge(d.entries);
    if (d.duels.length) await db.mergeDuels(d.duels);
    if (d.reps.length) await db.mergeReps(d.reps);
    if (d.name && !(await db.meta('name'))) await db.setMeta('name', d.name);
  }

  // 2. Фото: недостающие отправить или скачать.
  const entries = await db.entries();
  const live = entries.filter((e) => !e.deleted);
  const there = new Map(((await orNull(call(cfg, `/contents/${mineDir}/photos`))) ?? []).map((f) => [f.name, f.sha]));
  for (const e of live) {
    const local = await db.photo(e.date);
    const path = `${mineDir}/photos/${photoName(e)}`;
    if (local && !there.has(photoName(e))) await put(cfg, path, local.split(',')[1]);
    else if (!local && there.has(photoName(e))) await db.addPhoto(e.date, e.photoId ?? 0, await photoFrom(cfg, path));
  }

  // 3. Записи — после фото, чтобы друг не увидел день без снимка.
  const text = dataOf((await db.meta('name')) ?? '', entries, await db.duels(), await db.reps());
  if (text !== remoteText) await put(cfg, `${mineDir}/data.json`, toB64(text), remote?.sha);

  // 4. Убрать фото удалённых и заменённых дней.
  const keep = new Set(live.map(photoName));
  for (const [name, sha] of there) {
    if (!keep.has(name)) await call(cfg, `/contents/${mineDir}/photos/${name}`, { method: 'DELETE', body: { message: 'sync cleanup', sha } });
  }

  // 5. Друг.
  const his = await file(cfg, `${friendDir}/data.json`);
  if (his) {
    const d = parseBackup(fromB64(his.content.replace(/\s/g, '')));
    const have = (await db.meta('friendHave')) ?? {};
    const want = Object.fromEntries(d.entries.filter((e) => !e.deleted).map((e) => [e.date, photoName(e)]));
    await db.setFriendEntries(d, Object.keys(have).filter((k) => have[k] !== want[k]));
    const now = Object.fromEntries(Object.entries(have).filter(([k, v]) => want[k] === v));
    await db.setMeta('friendHave', now);
    for (const [date, name] of Object.entries(want)) {
      if (now[date]) continue;
      const img = await orNull(photoFrom(cfg, `${friendDir}/photos/${name}`));
      if (!img) continue;
      await db.addFriendPhoto(date, img);
      now[date] = name; await db.setMeta('friendHave', now);
    }
  }
}

let running = null;
let again = false;
// Одновременно идёт один обмен. Если во время него что-то изменилось, он повторится.
export function sync() {
  if (running) { again = true; return running; }
  running = (async () => {
    const cfg = await db.meta('sync');
    if (!cfg) return false;
    try {
      for (let tries = 0; ;) {
        again = false;
        try { await once(cfg); if (!again) break; } catch (e) {
          // Друг записал в ту же секунду: повторяем.
          if (![409, 422].includes(e.status) || ++tries > 4) throw e;
          await new Promise((r) => setTimeout(r, 400 * tries + Math.random() * 600));
        }
      }
      await db.setMeta('syncState', { at: Date.now(), error: '' });
      return true;
    } catch (e) {
      const old = await db.meta('syncState');
      await db.setMeta('syncState', { at: old?.at ?? 0, error: e.message, tried: Date.now() });
      throw e;
    }
  })().finally(() => { running = null; });
  return running;
}
