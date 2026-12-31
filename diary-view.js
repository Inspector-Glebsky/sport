// Экраны дневника: записи недели, роза ветров и дела одного направления.
import * as L from './logic.js';
import * as db from './db.js';
import * as J from './diary.js';
import { board, reps } from './board.js';

// Недописанный текст живёт в телефоне, пока не нажали «Готово»: приложение можно закрыть на полуслове.
const KEY = 'draft-';
const draft = {
  get: (d) => localStorage.getItem(KEY + d),
  set: (d, v) => localStorage.setItem(KEY + d, v),
  drop: (d) => localStorage.removeItem(KEY + d),
  dates: () => Object.keys(localStorage).filter((k) => k.startsWith(KEY)).map((k) => k.slice(KEY.length)).filter(L.isDate),
};
const opened = new Set(); // раскрытые «Мелочи»

export function diaryScreens({ h, ask, guard, render, autoSync, period, nice, MONTHS }) {
  const go = (hash) => () => { location.hash = hash; };
  const dayName = (d) => { const t = L.localToday(); return d === t ? 'Сегодня' : d === L.addDays(t, -1) ? 'Вчера' : period(d, d); };
  const names = async () => [(await db.meta('name')) || 'Я', (await db.meta('friend'))?.name || 'Друг'];
  const label = (who, name, text) => h('div', { className: `who ${who}` }, h('b', {}, name), h('span', { className: 'dim' }, text));

  // Лист снизу. Нажатие мимо закрывает его.
  function sheet(...kids) {
    const d = h('dialog', { className: 'sheet', onclose: () => d.remove(), onclick: (e) => { if (e.target === d) d.close(); } }, h('div', { className: 'in' }, kids));
    document.body.append(d); d.showModal();
    return d;
  }

  // Каждая фраза — кусок, на который можно нажать; отмеченное дело залито цветом автора.
  function text(day, who, onTap) {
    const box = h('p', { className: `text ${who}` });
    day.parts.forEach((p, i) => {
      if (i) box.append(p.br ? h('br') : ' ');
      const tap = onTap && { role: 'button', tabIndex: 0, onclick: () => onTap(p), onkeydown: (e) => { if (e.key === 'Enter') onTap(p); } };
      box.append(h('span', { className: p.n ? 'deed' : onTap ? 'tap' : '', ...tap }, p.t, p.n && h('b', {}, `${J.DIRS[p.dir]} ${p.n}`)));
    });
    return box;
  }

  function mark(day, p) {
    let dir = p.dir ?? null, n = p.n ?? 1;
    const body = h('div', { className: 'in' });
    const d = sheet(body);
    const save = (change) => guard(async () => {
      d.close();
      await db.putDay(day.date, day.parts.map((x) => (x === p ? change : x)));
      await render(true); autoSync(true);
    });
    const draw = () => body.replaceChildren(h('p', { className: 'say' }, p.t),
      h('div', { className: 'dirs' }, Object.entries(J.DIRS).map(([k, t]) => h('button', { 'aria-pressed': String(k === dir), onclick: () => { dir = k; draw(); } }, t))),
      h('div', { className: 'pts' }, [1, 2, 3].map((k) => h('button', { 'aria-pressed': String(k === n), onclick: () => { n = k; draw(); } }, h('b', {}, String(k)), J.SIZE[k]))),
      h('div', { className: p.n ? 'two' : '' },
        p.n && h('button', { className: 'bad', onclick: save({ t: p.t, br: p.br }) }, 'Убрать'),
        h('button', { className: 'main', disabled: !dir, onclick: () => save({ t: p.t, br: p.br, dir, n })() }, p.n ? 'Сохранить' : 'Отметить')));
    draw();
  }

  // Моя запись: пока есть черновик или записи ещё нет — поле, иначе текст, в котором отмечают дела.
  function mine(date, old) {
    const saved = draft.get(date);
    if (old && saved === null) {
      return [text(old, 'me', (p) => mark(old, p)), J.points([old]) === 0 && h('p', { className: 'dim' }, 'Нажми на фразу с делом'),
        h('button', { onclick: guard(async () => { draft.set(date, J.join(old.parts)); await render(true); document.getElementById(`w-${date}`)?.focus(); }) }, 'Править')];
    }
    const area = h('textarea', { id: `w-${date}`, rows: 4, maxLength: J.MAX, placeholder: 'Как прошёл день', 'aria-label': `Дневник, ${nice(date)}`, value: saved ?? '' });
    const grow = () => { area.style.height = 'auto'; area.style.height = `${area.scrollHeight + 2}px`; };
    area.addEventListener('input', () => { draft.set(date, area.value); grow(); });
    area.grow = grow; // высоту меряет draw в app.js, когда поле уже на экране
    return [area, h('button', { className: 'main', onclick: guard(async () => {
      const now = area.value.trim();
      if (!now && old && !(await ask('Удалить запись?', 'Удалить'))) return;
      if (!now && !old) { draft.drop(date); area.blur(); await render(true); return; }
      if (now !== (old ? J.join(old.parts) : '')) await db.putDay(date, J.recut(now, old?.parts ?? []));
      draft.drop(date);
      document.activeElement?.blur?.(); // на айфоне поле остаётся активным, и экран бы не обновился
      await render(true); autoSync(true);
    }) }, 'Готово')];
  }

  const both = async (from, to) => [await db.diary(from, to), await db.diary(from, to, 'friend')];
  const score = async (a, b, dir) => { const e = board('diary', { a: J.points(a, dir), b: (await db.meta('friend')) ? J.points(b, dir) : null, names: await names(), soft: reps(J.points(a, dir), J.points(b, dir)), small: true }); e.classList.add('low'); return e; };
  const head = (title, btn, hash) => h('div', { className: 'top' }, h('h2', {}, title), h('button', { onclick: go(hash) }, btn));

  async function week() {
    const today = L.localToday(), start = L.weekStart(today), yesterday = L.addDays(today, -1);
    // В понедельник видно и воскресенье: вчерашний день ещё можно дописать.
    const from = start < yesterday ? start : yesterday;
    for (const d of draft.dates()) if (d < yesterday && !draft.get(d).trim()) draft.drop(d);
    const late = draft.dates().filter((d) => d < from), first = [from, ...late].sort()[0];
    const [me, him] = await both(first, today), [myName, hisName] = await names();
    const last = him.at(-1)?.date;
    if (last && last > ((await db.meta('diarySeen')) ?? '')) await db.setMeta('diarySeen', last);
    const cards = [];
    for (let d = today; d >= first; d = L.addDays(d, -1)) {
      const old = me.find((e) => e.date === d), his = him.find((e) => e.date === d), edit = d >= yesterday || late.includes(d);
      if (d < from && !late.includes(d)) continue;
      const sum = (e) => { const n = e ? J.points([e]) : 0; return `${dayName(d)}${n ? ` · +${n}` : ''}`; };
      if (old || d === today || (edit && draft.get(d) !== null)) cards.push(h('section', { className: 'card' }, label('me', myName, sum(old)), edit ? mine(d, old) : text(old, 'me')));
      else if (d === yesterday) cards.push(h('section', { className: 'card' }, h('button', { onclick: guard(async () => { draft.set(d, ''); await render(true); document.getElementById(`w-${d}`)?.focus(); }) }, 'Записать вчерашний день')));
      if (his && d >= from) cards.push(h('section', { className: 'card' }, label('him', hisName, sum(his)), text(his, 'him')));
    }
    const now = (l) => l.filter((e) => e.date >= start);
    return [await score(now(me), now(him)), head('Неделя', 'Роза', '#diary/rose/week'), ...cards];
  }

  // Лепесток: половина моя, половина друга, длина — очки. Нажимается весь сектор вместе с подписью.
  function rose(me, him, open) {
    const NS = 'http://www.w3.org/2000/svg', R = 118, keys = Object.keys(J.DIRS), A = keys.map((k) => J.points(me, k)), B = keys.map((k) => J.points(him, k));
    const { step, rings } = J.scale(Math.max(...A, ...B)), len = (v) => R * v / (step * rings);
    const el = (t, a, ...kids) => { const e = document.createElementNS(NS, t); for (const [k, v] of Object.entries(a)) e.setAttribute(k, v); e.append(...kids); return e; };
    const pt = (r, a) => [r * Math.sin(a), -r * Math.cos(a)].map((v) => v.toFixed(2));
    const svg = el('svg', { viewBox: '-180 -172 360 344', class: 'rose' });
    for (let k = 1; k <= rings; k++) svg.append(el('circle', { r: len(k * step).toFixed(2) }));
    const sector = (r, a, b) => `M0 0L${pt(r, a).join(' ')}A${r} ${r} 0 0 1 ${pt(r, b).join(' ')}Z`;
    keys.forEach((k, i) => {
      const mid = i * Math.PI / 3, half = Math.PI / 6 - .05;
      if (A[i]) svg.append(el('path', { class: 'a', d: sector(len(A[i]), mid - half, mid) }));
      if (B[i]) svg.append(el('path', { class: 'h', d: sector(len(B[i]), mid, mid + half) }));
      const [x, y] = pt(R + 27, mid).map(Number);
      svg.append(el('text', { x, y: y - 2 }, J.DIRS[k]), el('text', { x, y: y + 17, class: 'n' }, el('tspan', { class: 'a' }, String(A[i])), ' : ', el('tspan', { class: 'h' }, String(B[i]))));
    });
    keys.forEach((k, i) => {
      const a = i * Math.PI / 3 - Math.PI / 6, hit = el('path', { class: 'hit', role: 'button', tabindex: 0, 'aria-label': `${J.DIRS[k]}: ${A[i]} и ${B[i]}`, d: sector(168, a, a + Math.PI / 3) });
      hit.addEventListener('click', () => open(k)); hit.addEventListener('keydown', (e) => { if (e.key === 'Enter') open(k); });
      svg.append(hit);
    });
    return svg;
  }

  // Дела направления. Неделя — всё по дням. Месяц — по неделям, крупное сверху, мелочи свёрнуты.
  function deeds(me, him, dir, month, end, hisName, myName) {
    const all = [...me.map((e) => ({ e, who: 'me' })), ...him.map((e) => ({ e, who: 'him' }))].sort((a, b) => b.e.date.localeCompare(a.e.date))
      .flatMap(({ e, who }) => e.parts.filter((p) => p.n && p.dir === dir).map((p) => ({ e, who, p })));
    if (!all.length) return [h('p', { className: 'dim' }, 'Пока пусто')];
    const groups = new Map();
    for (const x of all) { const k = month ? L.weekStart(x.e.date) : x.e.date; groups.set(k, [...(groups.get(k) ?? []), x]); }
    // Дело — короткая фраза, а рассказ о нём стоит рядом, поэтому открывается весь день.
    const whole = ({ e, who }) => { const d = sheet(label(who, who === 'me' ? myName : hisName, dayName(e.date)), text(e, who), h('button', { onclick: () => d.close() }, 'Закрыть')); };
    const row = (x) => h('button', { className: `did ${x.who} ${x.p.n === 3 ? 'big' : ''}`, onclick: () => whole(x) },
      h('span', {}, x.p.t.replace(/\.$/, ''), month && h('small', {}, `  ${Number(x.e.date.slice(8))}-го`)), h('b', {}, String(x.p.n)));
    return [...groups].map(([k, l]) => {
      const sum = (who) => String(l.filter((x) => x.who === who).reduce((a, x) => a + x.p.n, 0));
      const main = month ? l.filter((x) => x.p.n > 1).sort((a, b) => b.p.n - a.p.n) : l, small = month ? l.filter((x) => x.p.n === 1) : [];
      const key = `${dir}/${k}`, shown = opened.has(key) || small.length === 1 || !main.length;
      const list = h('div', { className: 'list' }, main.map(row), shown ? small.map(row)
        : small.length > 0 && h('button', { className: 'more', onclick: (ev) => { opened.add(key); ev.currentTarget.replaceWith(...small.map(row)); } }, `Мелочи: ${small.length}`));
      const last = L.addDays(k, 6);
      return h('section', { className: 'card' }, h('div', { className: 'month' }, h('h2', {}, month ? period(k < `${month}-01` ? `${month}-01` : k, last > end ? end : last) : dayName(k)),
        h('span', { className: 'tally' }, h('b', {}, sum('me')), ' : ', h('b', {}, sum('him')))), list);
    });
  }

  async function roseView(dir, arg) {
    const today = L.localToday(), now = today.slice(0, 7);
    const month = arg === 'week' ? null : /^\d{4}-(0[1-9]|1[0-2])$/.test(arg ?? '') && arg < now ? arg : now;
    const from = month ? `${month}-01` : L.weekStart(today), end = month ? L.addDays(L.addDays(`${month}-28`, 4).slice(0, 8) + '01', -1) : L.addDays(from, 6);
    const [me, him] = await both(from, end), [myName, hisName] = await names();
    const base = dir ? `#diary/${dir}` : '#diary/rose', here = month && month !== now ? month : month ? 'month' : 'week';
    const step = (n) => { const d = n < 0 ? L.addDays(`${month}-01`, -1) : L.addDays(`${month}-28`, 4); return d.slice(0, 7); };
    const first = (await db.diaryMonths(true))[0] ?? now;
    return [await score(me, him, dir), dir ? head(J.DIRS[dir], 'Роза', `#diary/rose/${here}`) : head('Роза ветров', 'Записи', '#diary'),
      h('div', { className: 'kinds', role: 'group', 'aria-label': 'Период' }, h('button', { 'aria-pressed': String(!month), onclick: go(`${base}/week`) }, 'Неделя'), h('button', { 'aria-pressed': String(!!month), onclick: go(`${base}/month`) }, 'Месяц')),
      // Листать есть что, только когда записи есть не в одном месяце.
      month && first < now && h('div', { className: 'step wide' }, h('button', { 'aria-label': 'Предыдущий месяц', disabled: month <= first, onclick: go(`${base}/${step(-1)}`) }, '‹'),
        h('h2', {}, `${MONTHS[Number(month.slice(5)) - 1]}${month.slice(0, 4) === today.slice(0, 4) ? '' : ` ${month.slice(0, 4)}`}`),
        h('button', { 'aria-label': 'Следующий месяц', disabled: month >= now, onclick: go(`${base}/${step(1)}`) }, '›')),
      ...(dir ? deeds(me, him, dir, month, end, hisName, myName) : [rose(me, him, (k) => { location.hash = `#diary/${k}/${here}`; })])];
  }

  return {
    diary: (a, b) => (a === 'rose' ? roseView(null, b) : Object.hasOwn(J.DIRS, a ?? '') ? roseView(a, b) : week()),
    // Запись дня для «Отчёта».
    dayText: async (date, who) => { const [e] = await db.diary(date, date, who === 'him' ? 'friend' : 'me'); return e && text(e, who); },
    // Друг написал, а я ещё не видел.
    fresh: async () => { const m = (await db.diaryMonths(true)).at(-1); if (!m) return false; const l = await db.diary(`${m}-01`, `${m}-31`, 'friend'); return !!l.length && l.at(-1).date > ((await db.meta('diarySeen')) ?? ''); },
  };
}
