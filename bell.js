// Трофей-гантель за выигранную битву: блины собраны из моих повторений в ней.
// Взятая отметка — блин с числом: чем старше, тем он выше и ближе к ручке.
// Снаружи до четырёх тонких дисков — четверти пути до следующей отметки. Вместе они занимают ровно один блин,
// поэтому гантель за большее число никогда не короче.
import { MARKS } from './duels.js';

const TALL = [58, 64, 70, 76, 82, 87, 92, 96, 100], PLATE = 16.5, STEP = 3, GAP = 1.5, GRIP = 17, NUT = 4, FULL = 34;
export function load(kind, n) {
  const done = MARKS[kind].filter((m) => m <= n), last = done.at(-1) ?? 0, next = MARKS[kind][done.length] ?? 0;
  const q = next ? (n - last) / (next - last) * 4 : 0;
  const parts = done.map((m, i) => ({ key: `m${m}`, text: String(m), H: TALL[i], w: PLATE })).reverse();
  for (let i = 0; i < Math.ceil(q); i++) parts.push({ key: `s${i}`, H: Math.round(8 + (FULL - 8) * Math.min(1, q - i)), w: STEP });
  const now = TALL[done.length - 1] ?? FULL, tall = now + ((TALL[done.length] ?? now) - now) * q / 4;
  let x = GRIP; for (const o of parts) { o.x = x; x += o.w + GAP; }
  return { parts, next, end: x, half: x + NUT, tall };
}

const el = (tag, cls, ...kids) => { const e = document.createElement(tag); if (cls) e.className = cls; e.append(...kids); return e; };
const WIDTH = 236; // место под гантель в карточке трофея
export function bell(kind, n) {
  const { parts, end, half, tall } = load(kind, n);
  const bar = el('div', 'bar', el('i', 'grip'));
  bar.style.transform = `scale(${Math.min(1.6, WIDTH / 2 / half, 104 / tall)})`;
  for (const side of [0, 1]) {
    const put = (cls, x, w, H, ...kids) => {
      const e = el('i', cls, ...kids);
      e.style.transform = `translateX(${side ? x : -x - w}px)`;
      if (H) { e.style.height = `${H}px`; e.style.marginTop = `${-H / 2}px`; }
      bar.append(e);
    };
    put(`nut${side ? '' : ' left'}`, end, NUT);
    for (const p of parts) put(p.text ? 'plate' : 'step', p.x, p.w, p.H, ...(p.text ? [el('span', '', p.text)] : []));
  }
  const rod = el('div', 'rod', bar); rod.setAttribute('aria-hidden', 'true');
  return rod;
}

const FORMS = { push: ['отжимание', 'отжимания', 'отжиманий'], pull: ['подтягивание', 'подтягивания', 'подтягиваний'], dips: ['раз на брусьях', 'раза на брусьях', 'раз на брусьях'] };
const word = (kind, n) => FORMS[kind][{ one: 0, few: 1 }[new Intl.PluralRules('ru').select(n)] ?? 2];
// Победа на миг заливает экран моим цветом.
let flash, hush;
export function victory(kind, n) {
  if (!flash) { flash = el('button', 'flash'); flash.addEventListener('click', () => flash.classList.remove('on')); document.body.append(flash); void flash.offsetWidth; }
  flash.replaceChildren('Победа', el('b', '', String(n)), word(kind, n)); flash.classList.add('on');
  clearTimeout(hush); hush = setTimeout(() => flash.classList.remove('on'), 2600);
}
