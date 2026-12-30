// Табло: два поля, граница съезжает к тому, у кого меньше. Элемент живёт между перерисовками экрана,
// поэтому движение не обрывается. Цифра всегда одного кегля и только масштабируется: иначе она дрожит.
const EM = 240, WIDE = [.47, .47, .87, 1.28, 1.7, 2.1], CAP = .665, LOW = .075, ROLL = 480;
const still = matchMedia('(prefers-reduced-motion: reduce)');
const boards = new Map();
let frame = 0, last = 0;

// Равный счёт делит пополам. Дальше граница едет всё медленнее и не заходит за 22%, чтобы число отстающего читалось.
export const share = (a, b, soft) => 50 + 28 * Math.tanh((a - b) / soft);
export const DAYS = 10;
export const reps = (a, b) => 6 + (a + b) * .12;

const el = (tag, cls, ...kids) => { const e = document.createElement(tag); if (cls) e.className = cls; e.append(...kids); return e; };
function digits(now, old) {
  const n = Math.max(now.length, old.length), a = now.padStart(n), b = old.padStart(n);
  return [...a].map((x, i) => (x === b[i] ? el('i', '', el('u', '', x)) : el('i', '', el('u', 'was', b[i].trim()), el('u', '', x.trim()))));
}
function put(num, text, roll) {
  if (num.text === text) return;
  const go = roll && num.text && !still.matches;
  num.el.replaceChildren(...digits(text, go ? num.text : text));
  num.text = text; num.to = WIDE[Math.min(5, text.length)]; num.wide ??= num.to; num.t = go ? 0 : ROLL;
  num.el.style.setProperty('--p', go ? 0 : 1);
}
function place(st) {
  const W = st.el.clientWidth, H = st.el.clientHeight, m = st.s / 100;
  if (!W) return;
  st.el.style.setProperty('--s', `${st.s}%`);
  st.nums.forEach((o, i) => {
    const x = i ? W * m : 0, w = Math.max(0, W * (i ? 1 - m : m) - 24);
    const z = Math.min(w * .98 / (o.wide * EM), H * .62 / (CAP * EM));
    o.el.style.transform = `translate(${x + 12}px,${H - 14 + LOW * EM * z - .74 * EM}px) scale(${z})`;
    o.name.style.transform = `translateX(${x + 12}px)`; o.name.style.width = `${w}px`;
  });
}
function tick(now) {
  const dt = Math.min(.05, (now - last) / 1000 || .016); last = now;
  let more = false;
  for (const st of boards.values()) {
    if (!st.live || !st.el.isConnected) continue;
    if (!st.held) for (let i = 0; i < 10; i++) { st.v += ((st.to - st.s) * st.k * st.k - 2 * st.z * st.k * st.v) * dt / 10; st.s += st.v * dt / 10; }
    let busy = st.held || Math.abs(st.to - st.s) > .02 || Math.abs(st.v) > .05;
    if (!busy) { st.s = st.to; st.v = 0; }
    for (const o of st.nums) {
      const d = o.to - o.wide;
      if (Math.abs(d) > .002) { o.wide += d * (1 - Math.exp(-dt * 12)); busy = true; } else o.wide = o.to;
      if (o.t < ROLL) {
        o.t = Math.min(ROLL, o.t + dt * 1000); const q = o.t / ROLL; busy = true;
        o.el.style.setProperty('--p', q * q * (3 - 2 * q));
        if (q === 1) o.el.replaceChildren(...digits(o.text, o.text));
      }
    }
    place(st); st.live = busy; more ||= busy;
  }
  frame = more ? requestAnimationFrame(tick) : 0;
}
function wake(st) { st.live = true; if (!frame) { last = performance.now(); frame = requestAnimationFrame(tick); } }
// k — скорость пружины, z — затухание: 1 без отскока, меньше 1 с отскоком.
function move(st, to, k = 9, z = 1) { st.to = to; st.k = k; st.z = z; if (still.matches) { st.s = to; st.v = 0; } wake(st); }
const sized = new ResizeObserver((list) => { for (const { target } of list) { const st = boards.get(target.dataset.id); if (st) { place(st); wake(st); } } });

function create(id, small) {
  const nums = [0, 1].map(() => ({ el: el('b'), name: el('p'), text: '', t: ROLL }));
  const box = el('div', `hero${small ? ' small' : ''}`, el('div', 'fill'), nums[0].name, nums[0].el, nums[1].name, nums[1].el);
  box.setAttribute('role', 'img'); box.dataset.id = id;
  const st = { el: box, nums, s: 50, v: 0, to: 50, k: 9, z: 1 };
  const show = (roll, ...t) => { t.forEach((x, i) => put(nums[i], x, roll)); wake(st); };
  const back = () => { clearTimeout(st.gap); st.gap = 0; show(true, String(st.a), String(st.b)); };
  let grab = null;
  box.addEventListener('pointerdown', (e) => { grab = { x: e.clientX, s: st.s, far: 0 }; try { box.setPointerCapture(e.pointerId); } catch { /* касание уже кончилось */ } });
  box.addEventListener('pointermove', (e) => {
    if (!grab) return;
    const d = e.clientX - grab.x; grab.far = Math.max(grab.far, Math.abs(d));
    if (grab.far > 5) { st.held = true; st.v = 0; st.s = Math.min(88, Math.max(12, grab.s + d / box.clientWidth * 100)); wake(st); }
  });
  const drop = (e) => {
    if (!grab) return;
    const { far } = grab; grab = null; st.held = false;
    if (far > 5) { move(st, st.home, 13, .5); return; }
    if (e.type !== 'pointerup' || st.b === null || st.idle) return;
    if (st.gap) { back(); return; }
    const d = st.a - st.b, sign = (n) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0');
    show(true, sign(d), sign(-d)); st.gap = setTimeout(back, 2500);
  };
  box.addEventListener('pointerup', drop); box.addEventListener('pointercancel', drop);
  sized.observe(box); boards.set(id, st);
  return st;
}

// idle: просто цифры, разрыв по нажатию не нужен. b === null: друга ещё нет. flood: при обгоне мой цвет на миг заливает всё.
export function board(id, { a, b, names, soft, small, flood, idle }) {
  const old = boards.get(id), st = old ?? create(id, small);
  const over = flood && old && !still.matches && b !== null && st.b !== null && st.a <= st.b && a > b;
  if (st.gap && (st.a !== a || st.b !== b)) { clearTimeout(st.gap); st.gap = 0; }
  st.a = a; st.b = b; st.idle = idle; st.home = b === null ? 50 : share(a, b, soft);
  st.nums.forEach((o, i) => { o.name.textContent = names[i]; });
  if (!st.gap) { put(st.nums[0], String(a), !!old); put(st.nums[1], b === null ? '–' : String(b), !!old); }
  st.el.setAttribute('aria-label', `${names[0]}: ${a}, ${names[1]}: ${b ?? 'нет данных'}`);
  clearTimeout(st.flood);
  if (over) { move(st, 100, 11); st.flood = setTimeout(() => move(st, st.home), 750); } else if (!st.held) move(st, st.home);
  return st.el;
}

// Полоска рейтинга: та же граница, только тонкая. Помнит прошлую долю, чтобы не начинать с середины при каждом обновлении.
const shares = new Map();
export function bar(id, a, b) {
  const to = b === null ? 100 : share(a, b, reps(a, b));
  const e = el('span', 'split', el('span', 'fill'), el('span', 'n', String(a)));
  if (b !== null) e.append(el('span', 'n', String(b)));
  e.style.setProperty('--s', `${shares.get(id) ?? 50}%`); shares.set(id, to);
  requestAnimationFrame(() => requestAnimationFrame(() => e.style.setProperty('--s', `${to}%`)));
  return e;
}
