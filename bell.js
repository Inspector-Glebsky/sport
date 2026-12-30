// Трофей-гантель. Взятая отметка — блин с числом навсегда: чем старше, тем он выше и ближе к ручке.
// Снаружи четыре тонких диска — четверти пути до следующей отметки, последний растёт с каждым повтором.
// Вместе с зазорами они занимают ровно один блин и на отметке сливаются в него, поэтому гантель не худеет.
import { MARKS } from './duels.js';

const TALL = [58, 64, 70, 76, 82, 87, 92, 96, 100], PLATE = 16.5, STEP = 3, GAP = 1.5, GRIP = 17, NUT = 4, FULL = 34;
export function load(kind, n) {
  const done = MARKS[kind].filter((m) => m <= n), last = done.at(-1) ?? 0, next = MARKS[kind][done.length] ?? 0;
  const q = next ? (n - last) / (next - last) * 4 : 0;
  const parts = done.map((m, i) => ({ key: `m${m}`, text: String(m), H: TALL[i], w: PLATE })).reverse();
  for (let i = 0; i < Math.ceil(q); i++) parts.push({ key: `s${i}`, H: Math.round(8 + (FULL - 8) * Math.min(1, q - i)), w: STEP });
  // Место под более высокий блин освобождаем заранее, по пути к нему, иначе на отметке гантель рывком сожмётся.
  const now = TALL[done.length - 1] ?? FULL, tall = now + ((TALL[done.length] ?? now) - now) * q / 4;
  let x = GRIP; for (const o of parts) { o.x = x; x += o.w + GAP; }
  return { parts, next, end: x, half: x + NUT, tall };
}

const el = (tag, cls, ...kids) => { const e = document.createElement(tag); if (cls) e.className = cls; e.append(...kids); return e; };
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const bells = new Map();

function roll(e, from, to) {
  cancelAnimationFrame(e.raf);
  if (from === to || calm()) { e.textContent = to; return; }
  let t0 = 0;
  const step = (t) => { t0 ||= t; const q = Math.min(1, (t - t0) / 600); e.textContent = Math.round(from + (to - from) * (1 - (1 - q) ** 3)); if (q < 1) e.raf = requestAnimationFrame(step); };
  e.raf = requestAnimationFrame(step);
}
function fit(o, now) {
  const W = o.rod.clientWidth;
  if (!W) return;
  if (now) o.bar.style.transition = 'none';
  o.bar.style.transform = `scale(${Math.min(1.6, W / 2 / o.size.half, 104 / o.size.tall)})`;
  if (now) { void o.bar.offsetWidth; o.bar.style.transition = ''; }
}
function draw(o, n) {
  const first = !o.size, { parts, next, end } = o.size = load(o.kind, n);
  roll(o.num, o.n ?? n, n); o.n = n; o.goal.textContent = next ? `/ ${next}` : '';
  o.rod.setAttribute('aria-label', `Взятые отметки: ${parts.filter((p) => p.text).map((p) => p.text).join(', ') || 'пока нет'}`);
  const at = (e, side, x, w) => { e.style.transform = `translateX(${side ? x : -x - w}px)`; };
  const tall = (e, H) => { e.style.height = `${H}px`; e.style.marginTop = `${-H / 2}px`; };
  o.nuts.forEach((e, side) => at(e, side, end, NUT));
  for (const p of parts) {
    let pair = o.on.get(p.key);
    if (!pair) {
      pair = [0, 1].map(() => el('i', p.text ? 'plate' : 'step', ...(p.text ? [el('span', '', p.text)] : [])));
      o.on.set(p.key, pair);
      pair.forEach((e, side) => { at(e, side, p.x, p.w); tall(e, first ? p.H : 0); o.bar.append(e); });
      void o.bar.offsetWidth;
    }
    pair.forEach((e, side) => { at(e, side, p.x, p.w); tall(e, p.H); });
  }
  const keep = new Set(parts.map((p) => p.key));
  for (const [key, pair] of o.on) if (!keep.has(key)) { o.on.delete(key); pair.forEach((e) => { e.style.opacity = 0; setTimeout(() => e.remove(), 260); }); }
  fit(o, first);
}
function create(kind, name) {
  const o = { kind, num: el('span', 'num'), goal: el('span', 'goal'), info: el('span', 'tally'), nuts: [0, 1].map(() => el('i', 'nut')), on: new Map() };
  o.bar = el('div', 'bar', el('i', 'grip'), ...o.nuts); o.rod = el('div', 'rod', o.bar); o.rod.setAttribute('role', 'img');
  o.el = el('div', 'bell', el('div', 'month', el('span', '', name, ' ', o.num, ' ', o.goal), o.info), o.rod);
  new ResizeObserver(() => fit(o, true)).observe(o.rod);
  bells.set(kind, o);
  return o;
}
// Элемент живёт между перерисовками экрана. Рост показываем, когда он уже на экране: раньше анимация не запустится.
export function bell(kind, name, n, info) {
  const old = bells.get(kind), o = old ?? create(kind, name);
  o.info.replaceChildren(...info); o.want = n;
  if (!old) draw(o, n);
  else if (o.n !== n) requestAnimationFrame(() => requestAnimationFrame(() => { if (o.n !== o.want) draw(o, o.want); }));
  return o.el;
}

// Новая отметка на миг заливает экран моим цветом.
let flash, hush;
const WORDS = { push: 'отжиманий', pull: 'подтягиваний', dips: 'раз на брусьях' };
export function cheer(kind, was, now) {
  const mark = MARKS[kind].filter((m) => m > was && m <= now).at(-1);
  if (!mark) return;
  if (!flash) { flash = el('button', 'flash'); flash.addEventListener('click', () => flash.classList.remove('on')); document.body.append(flash); void flash.offsetWidth; }
  flash.replaceChildren(el('b', '', String(mark)), WORDS[kind]); flash.classList.add('on');
  clearTimeout(hush); hush = setTimeout(() => flash.classList.remove('on'), 1900);
}
