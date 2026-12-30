// Правила битв. У каждого своя половина записи: вызов и согласие, подходы. Чужую половину только читаем.
export const KINDS = { push: 'Отжимания', pull: 'Подтягивания', dips: 'Брусья' };
export const DAY = 86400000;
const INVITE = 2 * DAY; // сколько ждём ответа на вызов
const WAIT = 2 * DAY;   // сколько ждём последние подходы того, кто не открывает приложение

const num = (v) => (Number.isSafeInteger(v) && v > 0 ? v : 0);

// Чужому файлу не доверяем: берём только известные поля.
export function cleanDuel(d) {
  if (!d || typeof d !== 'object' || !/^\d{13}-[ab]$/.test(d.id) || !Object.hasOwn(KINDS, d.kind)) return null;
  return {
    id: d.id, kind: d.kind, acceptedAt: num(d.acceptedAt),
    declined: d.declined === true, cancelled: d.cancelled === true, closed: d.closed === true,
    sets: (Array.isArray(d.sets) ? d.sets : []).slice(0, 200)
      .map((s) => ({ at: num(s?.at), n: num(s?.n) })).filter((s) => s.at && s.n && s.n <= 1000),
    updatedAt: num(d.updatedAt),
  };
}
export const cleanDuels = (list) => (Array.isArray(list) ? list : []).map(cleanDuel).filter(Boolean);

// Подходы вне битв. at — время и заодно номер, удалённый остаётся с пометкой.
export function cleanReps(list) {
  return (Array.isArray(list) ? list : []).slice(-20000)
    .map((r) => ({ at: num(r?.at), kind: r?.kind, n: num(r?.n), updatedAt: num(r?.updatedAt), deleted: r?.deleted === true }))
    .filter((r) => r.at && r.n && r.n <= 1000 && Object.hasOwn(KINDS, r.kind));
}
// Рейтинг: всё, что сделано вне тренировок, вместе с битвами.
export function totals(mine, his, list) {
  const sum = (reps, kind) => reps.filter((r) => r.kind === kind && !r.deleted).reduce((a, r) => a + r.n, 0);
  return Object.keys(KINDS).map((kind) => {
    const b = list.filter((x) => x.kind === kind);
    return { kind, my: sum(mine, kind) + b.reduce((a, x) => a + x.my, 0), his: sum(his, kind) + b.reduce((a, x) => a + x.his, 0) };
  });
}

// Складываем половины. role — моя папка (a или b), буква в номере битвы — кто позвал.
// Состояния: incoming, outgoing, declined, cancelled, expired, active, waiting, done.
export function battles(mine, his, role, now) {
  const M = new Map(mine.map((d) => [d.id, d]));
  const F = new Map(his.map((d) => [d.id, d]));
  const out = [];
  for (const id of new Set([...M.keys(), ...F.keys()])) {
    const m = M.get(id);
    const f = F.get(id);
    const host = id.endsWith(role);
    const inviter = host ? m : f;
    const guest = host ? f : m;
    if (!inviter && !guest?.acceptedAt) continue;
    const b = { id, kind: (inviter ?? guest).kind, host, invitedAt: Number(id.slice(0, 13)), startAt: 0, endAt: 0, my: 0, his: 0, sets: [], closed: !!m?.closed };
    if (guest?.acceptedAt) {
      b.startAt = guest.acceptedAt; b.endAt = b.startAt + DAY;
      const own = (d) => (d?.sets ?? []).filter((s) => s.at >= b.startAt && s.at < b.endAt);
      const sum = (l) => l.reduce((a, s) => a + s.n, 0);
      b.sets = own(m); b.my = sum(b.sets); b.his = sum(own(f));
      b.state = now < b.endAt ? 'active' : (m?.closed && f?.closed) || now >= b.endAt + WAIT ? 'done' : 'waiting';
    } else if (guest?.declined) b.state = 'declined';
    else if (inviter.cancelled) b.state = 'cancelled';
    else if (now >= b.invitedAt + INVITE) b.state = 'expired';
    else b.state = host ? 'outgoing' : 'incoming';
    out.push(b);
  }
  return out.sort((a, b) => b.invitedAt - a.invitedAt);
}

// Ничья даёт кубок обоим, пустая битва — никому.
export const cup = (b) => b.state === 'done' && b.my > 0 && b.my >= b.his;

// Отметки трофея. Подтягивания и брусья тяжелее, поэтому начинаются с 25.
const HARD = [25, 50, 100, 250, 500, 1000, 2500, 5000, 10000];
export const MARKS = { push: [50, 100, 250, 500, 1000, 2500, 5000, 10000, 20000], pull: HARD, dips: HARD };

// Только мой прогресс. Повторения — из рейтинга, битвы дают звёздочки и рекорд.
export function trophies(sums, list) {
  return sums.map(({ kind, my }) => {
    const l = list.filter((b) => b.kind === kind && b.state === 'done');
    return { kind, n: my, cups: l.filter(cup).length, best: Math.max(0, ...l.map((b) => b.my)) };
  });
}
