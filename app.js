import * as L from './logic.js';
import * as db from './db.js';
import * as D from './duels.js';
import { board, share, reps, DAYS } from './board.js';
import { bell, victory } from './bell.js';
import { diaryScreens } from './diary-view.js';
import { sync, connect, check, makeCode, readCode, Offline } from './sync.js';

const VERSION = '1.19'; // та же, что в sw.js: publish.sh это проверяет
const screen = document.getElementById('screen');
const MONTHS = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
const WD = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const nice = (d) => new Date(`${d}T12:00`).toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' });

// Элемент страницы. Текст всегда вставляется как текст, не как HTML.
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...kids.flat(3).filter((x) => x !== null && x !== undefined && x !== false));
  return el;
}

let toastTimer;
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.className = 'show';
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.className = ''; }, 3500);
}
// Своё окно вместо системного: в системном телефон показывает адрес сайта.
const ask = (text, yes) => new Promise((done) => {
  const d = h('dialog', { onclose: () => { d.remove(); done(d.returnValue === 'yes'); } }, h('p', {}, text),
    h('div', { className: 'two' }, h('button', { onclick: () => d.close() }, 'Отмена'), h('button', { className: 'bad', onclick: () => d.close('yes') }, yes)));
  document.body.append(d); d.showModal();
});
const guard = (fn) => async (...a) => {
  try { await fn(...a); } catch (e) { console.error(e); toast(e.message || 'Не получилось'); }
};

function filePicker(label, props, onFile) {
  return h('label', { className: 'file' }, label, h('input', { type: 'file', ...props, onchange: guard(async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (f) await onFile(f);
  }) }));
}

// Уменьшаем снимок. Перерисовка заодно убирает из файла место съёмки.
async function shrink(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); img.src = url;
    await img.decode().catch(() => { throw new Error('Не удалось открыть снимок'); });
    const k = Math.min(1, 1280 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = h('canvas', { width: Math.round(img.naturalWidth * k), height: Math.round(img.naturalHeight * k) });
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
    const out = c.toDataURL('image/jpeg', 0.75);
    if (!L.isPhoto(out)) throw new Error('Не удалось сжать снимок');
    return out;
  } finally { URL.revokeObjectURL(url); }
}

// Экран дня открывают из ленты, календаря и отчёта. Стрелка ведёт туда, откуда пришли, а не просто на главный.
const DETAIL = ['day', 'date', 'friend'];
let origin = '#home', parent = '#home', lastHash = '';
function trace(key) {
  const now = location.hash || '#home';
  if (now === lastHash) return;
  if (!DETAIL.includes(key)) origin = now; else if (!lastHash && key === 'date') origin = '#report';
  // Из дня в «Изменить тренировку» и обратно в тот же день.
  parent = key === 'day' && lastHash.startsWith('#date/') ? lastHash : origin;
  lastHash = now;
}
const back = (title) => h('div', { className: 'back' }, h('button', { 'aria-label': 'Назад', onclick: () => { location.hash = parent; } }, '‹'), title);

const FEED = 10;
const shortDay = (d) => new Date(`${d}T12:00`).toLocaleDateString('ru-RU', { weekday: 'short', day: 'numeric', month: 'long' });
// Последние тренировки обоих с фото.
async function feed(mine, friend, myName) {
  const all = [...mine.map((e) => ({ e, who: 'me' })), ...(friend?.entries ?? []).map((e) => ({ e, who: 'friend' }))]
    .filter(({ e }) => !e.deleted && e.date <= L.localToday())
    .sort((a, b) => b.e.date.localeCompare(a.e.date) || b.e.updatedAt - a.e.updatedAt).slice(0, FEED);
  const posts = await Promise.all(all.map(async ({ e, who }) => {
    const img = await db.photo(e.date, who);
    const his = who === 'friend';
    return h('button', { className: `post ${his ? 'his' : ''}`, onclick: () => { location.hash = his ? `#friend/${e.date}` : `#day/${e.date}`; } },
      img ? h('img', { src: img, alt: '' }) : h('i', {}),
      h('span', {}, h('b', {}, his ? friend.name || 'Друг' : myName), h('span', { className: 'dim' }, shortDay(e.date)),
        e.note && h('em', {}, e.note)));
  }));
  return posts.length > 0 && h('section', { className: 'card' }, posts);
}

// До старта вместо счёта — отсчёт: дни, часы, минуты и секунды на четырёх полях.
const startAt = new Date(`${L.RULES.start}T00:00`).getTime();
const word = (n, one, few, many) => ({ one, few })[new Intl.PluralRules('ru').select(n)] ?? many;
function countdown() {
  const s = Math.max(0, Math.ceil((startAt - Date.now()) / 1000)), two = (n) => String(n).padStart(2, '0');
  const [d, hh, mm, ss] = [Math.floor(s / 86400), Math.floor(s / 3600) % 24, Math.floor(s / 60) % 60, s % 60];
  const pair = (id, a, b, names) => board(id, { a, b, names, soft: 1e9, idle: true });
  return [pair('start-1', String(d), two(hh), [word(d, 'день', 'дня', 'дней'), word(hh, 'час', 'часа', 'часов')]),
    pair('start-2', two(mm), two(ss), [word(mm, 'минута', 'минуты', 'минут'), word(ss, 'секунда', 'секунды', 'секунд')])];
}
let clock;
function tickClock() {
  clearTimeout(clock);
  clock = setTimeout(() => {
    if (!screen.querySelector('.count')) return;
    if (Date.now() >= startAt) { render(); return; }
    if (!document.hidden) countdown();
    tickClock();
  }, 1005 - (Date.now() % 1000));
}

async function home() {
  const today = L.localToday();
  if (today < L.RULES.start) {
    const problem = await syncProblem(), [days, time] = countdown();
    tickClock();
    return [h('div', { className: 'count' }, days, h('h1', {}, 'До старта', problem), time)];
  }
  const mine = await db.entries();
  const friend = await db.meta('friend');
  const me = L.summary(mine, today);
  const him = friend && L.summary(friend.entries, today);
  const has = L.activeDates(mine, today).includes(today);
  const done = me.week >= L.RULES.weekMax;
  const myName = (await db.meta('name')) || 'Я';
  return [
    board('home', { a: me.year, b: him ? him.year : null, names: [myName, friend?.name || 'Друг'], soft: DAYS, flood: true }),
    await syncProblem(),
    h('h1', {}, done ? 'Неделя закрыта' : `На этой неделе ${me.week} из ${L.RULES.weekMax}`),
    h('div', { className: 'lamps' }, Array.from({ length: L.RULES.weekMax }, (_, i) => h('i', { className: i < me.week ? 'on' : '' }))),
    ...(await battles()).filter((b) => b.state === 'incoming').map((b) => h('button', { onclick: () => { location.hash = '#duels'; } }, `Вызов: ${D.KINDS[b.kind].toLowerCase()}`)),
    h('button', { className: has || done ? '' : 'main', onclick: () => { location.hash = `#day/${today}`; } },
      has ? 'Изменить сегодняшнюю тренировку' : 'Отметить тренировку'),
    await feed(mine, friend, myName),
  ];
}

// ---- Отчёт: календарь за месяц или год и обзор ----
const monthKey = (year, m) => `${year}-${String(m + 1).padStart(2, '0')}`;
const short = (d) => new Date(`${d}T12:00`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
const period = (a, b) => (a.slice(0, 7) === b.slice(0, 7) ? `${a === b ? '' : `${Number(a.slice(8))}–`}${short(b)}` : `${short(a)} – ${short(b)}`);

// Обзор: как граница двигалась неделя за неделей. Под мышью или пальцем — даты и счёт на конец недели.
function stream(weeks, year) {
  const first = `${year}-01-01`, pad = L.weekday(first), last = `${year}-12-31`;
  const day = (d) => Math.round((Date.parse(d) - Date.parse(first)) / D.DAY) + pad;
  const total = Math.floor(day(last) / 7) + 1;
  // Высота недели такая, чтобы год и кнопка под ним помещались на экран без прокрутки: палец на реке занят.
  const H = Math.max(6.5, Math.min(9, (innerHeight - 270) / total * 390 / Math.min(innerWidth, 520))), end = weeks.length * H;
  const raw = [[195, 0], ...weeks.map((w, i) => [share(w.me, w.him, DAYS) * 3.9, (i + 1) * H])];
  const mid = raw.map(([x, y], i) => (i && i < weeks.length ? [(raw[i - 1][0] + x * 2 + raw[i + 1][0]) / 4, y] : [x, y]));
  const line = (dx) => mid.map(([x, y], i) => (i ? `C${mid[i - 1][0] + dx} ${y - H / 2} ${x + dx} ${y - H / 2} ${x + dx} ${y}` : `${x + dx} ${y}`)).join('');
  const names = MONTHS.map((m, i) => {
    const y = day(`${monthKey(year, i)}-01`) / 7 * H + 21;
    return y > end - 2 && y - 16 < end ? '' : `<text x="16" y="${y}" class="${y < end ? 'past' : ''}">${m}</text>`;
  }).join('');
  const row = h('div', { className: 'row', hidden: true }), tip = h('div', { className: 'tip', hidden: true });
  const box = h('div', { className: 'stream' }, row, tip);
  // Поле друга начинается у границы, а не лежит под моим: так у краёв нет полос чужого цвета.
  box.insertAdjacentHTML('afterbegin', `<svg viewBox="0 0 390 ${total * H}" role="img" aria-label="Как менялся перевес по неделям">${end ? `<path class="b" d="M390 0L${line(-1)}L390 ${end}Z"/><path class="a" d="M0 0L${line(0)}L0 ${end}Z"/>` : ''}${names}</svg>`);
  const hide = () => { row.hidden = tip.hidden = true; };
  let shown = -1;
  const show = (cx, cy, touch) => {
    const r = box.getBoundingClientRect(), step = r.height / total, y = cy - r.top;
    // Палец легко соскальзывает ниже последней недели: тогда держим её, а мышь за краем прячет подсказку.
    const at = Math.floor(y / step), i = touch ? Math.max(0, Math.min(weeks.length - 1, at)) : at, w = weeks[i];
    if (!w) { hide(); return; }
    row.hidden = tip.hidden = false;
    row.style.top = `${i * step - 2}px`; row.style.height = `${step + 4}px`;
    tip.replaceChildren(period(w.from, w.to), h('b', {}, `${w.me} : ${w.him}`));
    // Палец закрывает то, что под ним, поэтому подсказка выше; у верхнего края уходит вниз.
    const far = touch ? 44 : 16, line = touch ? Math.min(y, (i + 1) * step) : y;
    const x = Math.min(Math.max(8, cx - r.left + (touch ? -tip.offsetWidth / 2 : far)), r.width - tip.offsetWidth - 8);
    tip.style.transform = `translate(${x}px,${line - far - tip.offsetHeight < -60 ? line + far : line - far - tip.offsetHeight}px)`;
    if (touch && shown !== i && shown >= 0) navigator.vibrate?.(6); // лёгкий щелчок на каждой неделе, где телефон умеет
    shown = i;
  };
  const point = (e) => show(e.clientX, e.clientY, e.pointerType !== 'mouse');
  box.addEventListener('pointerdown', point); box.addEventListener('pointermove', point);
  box.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') hide(); });
  // Иначе быстрый взмах по реке браузер считает прокруткой и глотает следующее нажатие.
  box.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
  // Сразу показываем последнюю неделю: видно, что по реке можно вести пальцем.
  if (weeks.length) requestAnimationFrame(() => { if (!box.isConnected) return; const r = box.getBoundingClientRect(); show(r.left + mid.at(-1)[0] / 390 * r.width, r.top + (weeks.length - .5) * r.height / total, true); });
  return box;
}

let calendarHash = '#report'; // откуда открыли обзор
async function report(arg) {
  const today = L.localToday();
  const friend = await db.meta('friend');
  const mine = await db.entries(), his = friend?.entries ?? [];
  const year = Math.max(Number(today.slice(0, 4)), Number(L.RULES.start.slice(0, 4)));
  const A = L.countedDates(mine, year, today), B = L.countedDates(his, year, today);
  const tally = (prefix) => { const n = (l) => String(l.filter((d) => d.startsWith(prefix)).length); return h('span', { className: 'tally' }, h('b', {}, n(A)), friend && [' : ', h('b', {}, n(B))]); };
  const go = (hash) => () => { location.hash = hash; };
  if (arg === 'river' && friend) {
    return [h('div', { className: 'month' }, h('h1', {}, 'Обзор'), tally(`${year}-`)), stream(L.yearWeeks(mine, his, year, today), year), h('button', { onclick: go(calendarHash) }, 'Календарь')];
  }
  // По аргументу, а не по адресу: пока грузились записи, адрес мог уже смениться на обзор.
  calendarHash = arg && arg !== 'river' ? `#report/${arg}` : '#report';

  const wrote = new Set([...(await db.diary(`${year - 1}-12-01`, today)), ...(await db.diary(`${year - 1}-12-01`, today, 'friend'))].map((e) => e.date));
  const sets = { m: new Set(A), mx: new Set(L.activeDates(mine, today)), h: new Set(B), hx: new Set(L.activeDates(his, today)) };
  const cls = (d) => `d ${sets.m.has(d) ? 'm' : sets.mx.has(d) ? 'mx' : ''} ${sets.h.has(d) ? 'h' : sets.hx.has(d) ? 'hx' : ''} ${wrote.has(d) ? 'wr' : ''} ${d === today ? 'now' : ''}`;
  const daysOf = (key) => { const first = `${key}-01`, out = []; for (let d = first; d.startsWith(key); d = L.addDays(d, 1)) out.push(d); return [Array.from({ length: L.weekday(first) }, () => null), out].flat(); };
  const open = (d) => (sets.hx.has(d) || wrote.has(d) ? `#date/${d}` : `#day/${d}`);
  const who = (d) => [sets.mx.has(d) && 'я', sets.hx.has(d) && (friend.name || 'друг'), wrote.has(d) && 'дневник'].filter(Boolean).join(', ');

  const now = today < L.RULES.start ? 0 : Number(today.slice(5, 7)) - 1;
  const one = arg !== 'year';
  const m = /^\d{4}-\d{2}$/.test(arg ?? '') ? Math.min(now, Math.max(0, Number(arg.slice(5)) - 1)) : now;
  const early = [...[...wrote].map((d) => [d, `#date/${d}`, `${nice(d)}, дневник`]), ...L.activeDates(mine, today).map((d) => [d, `#day/${d}`, nice(d)]), ...L.activeDates(his, today).map((d) => [d, `#friend/${d}`, `${nice(d)}, ${friend?.name || 'друг'}`])]
    .filter(([d]) => d < L.RULES.start).sort((x, y) => x[0].localeCompare(y[0]));
  return [
    h('div', { className: 'kinds', role: 'group', 'aria-label': 'Период' },
      h('button', { 'aria-pressed': String(one), onclick: go('#report') }, 'Месяц'), h('button', { 'aria-pressed': String(!one), onclick: go('#report/year') }, 'Год')),
    one ? h('div', { className: 'step' },
      h('button', { 'aria-label': 'Предыдущий месяц', disabled: m === 0, onclick: go(`#report/${monthKey(year, m - 1)}`) }, '‹'), h('h1', {}, MONTHS[m]),
      h('button', { 'aria-label': 'Следующий месяц', disabled: m >= now, onclick: go(`#report/${monthKey(year, m + 1)}`) }, '›'), tally(monthKey(year, m)))
      : h('div', { className: 'month' }, h('h1', {}, `${year} год`), tally(`${year}-`)),
    one ? h('div', { className: 'days' }, WD.map((w) => h('span', {}, w)), daysOf(monthKey(year, m)).map((d) => {
      if (!d) return h('i', { className: 'd none' });
      const n = h('span', {}, String(Number(d.slice(8))));
      return who(d) ? h('button', { className: cls(d), 'aria-label': `${nice(d)}: ${who(d)}`, onclick: go(open(d)) }, n) : h('div', { className: cls(d) }, n);
    }))
      : h('div', { className: 'year' }, MONTHS.map((name, i) => h('button', { onclick: go(`#report/${monthKey(year, Math.min(i, now))}`) }, name,
        h('span', { className: 'grid' }, daysOf(monthKey(year, i)).map((d) => h('i', { className: d ? cls(d) : 'd none' })))))),
    friend && h('button', { onclick: go('#report/river') }, 'Обзор'),
    early.length > 0 && (!one || today < L.RULES.start) && h('section', { className: 'card' }, h('h2', {}, 'До начала счёта'), early.map(([, hash, text]) => h('button', { onclick: go(hash) }, text))),
  ];
}

// День из отчёта: тренировки и дневник обоих.
async function dateView(date) {
  if (!L.isDate(date)) return [back(h('h1', {}, 'Записи нет'))];
  const friend = await db.meta('friend'), find = (l) => l?.find((x) => x.date === date && !x.deleted);
  const side = async (who, name, e, words) => {
    if (!e && !words) return null;
    const img = e && await db.photo(date, who === 'me' ? 'me' : 'friend');
    return h('section', { className: 'card' }, h('h2', { className: who }, name), img && h('img', { className: 'photo', src: img, alt: 'Фото тренировки' }), e?.note && h('p', {}, e.note),
      who === 'me' && e && h('button', { onclick: () => { location.hash = `#day/${date}`; } }, 'Изменить тренировку'), words);
  };
  const cards = [await side('me', (await db.meta('name')) || 'Я', find(await db.entries()), await diary.dayText(date, 'me')), await side('him', friend?.name || 'Друг', find(friend?.entries), await diary.dayText(date, 'him'))];
  return [back(h('h1', {}, nice(date))), ...cards, !cards.some(Boolean) && h('p', { className: 'dim' }, 'Записи нет')];
}

async function friendDay(date) {
  const friend = await db.meta('friend');
  const e = friend?.entries.find((x) => x.date === date && !x.deleted);
  if (!e) return [back(h('h1', {}, 'Записи нет'))];
  const img = await db.photo(date, 'friend');
  return [back(h('h1', {}, nice(date))), h('section', { className: 'card' }, h('h2', {}, friend.name || 'Друг'),
    img ? h('img', { className: 'photo', src: img, alt: 'Фото друга' }) : h('p', { className: 'dim' }, 'Фото нет'),
    e.note && h('p', {}, e.note))];
}

async function day(date) {
  const today = L.localToday();
  if (!L.isDate(date)) date = today;
  const all = (await db.entries()).filter((e) => !e.deleted);
  const old = all.find((e) => e.date === date);
  if (!old && today < L.RULES.start) return home(); // отмечать ещё рано
  let img = await db.photo(date);
  let fresh = null;

  const note = h('textarea', { rows: 2, maxLength: 500, placeholder: 'Заметка', 'aria-label': 'Заметка', value: old?.note ?? '' });
  // Поле само растёт под текст.
  const grow = () => { note.style.height = 'auto'; note.style.height = `${note.scrollHeight + 2}px`; };
  note.addEventListener('input', grow);
  note.grow = grow; // высоту меряет draw, когда поле уже на экране

  // Выбор дня: только недели, в которых ещё можно что-то внести. День с записью открывает её.
  const free = L.openDays(today);
  if (!old && !free.includes(date)) date = today;
  const taken = new Set(all.map((e) => e.date));
  const title = h('h1', {}, old ? nice(date) : '');
  const picker = h('div', { className: 'week pick', role: 'group', 'aria-label': 'Дата' });
  const paintDays = () => {
    title.textContent = nice(date);
    const end = L.addDays(L.weekStart(today), 6);
    const days = [];
    for (let d = L.weekStart(free[0]); d <= end; d = L.addDays(d, 1)) days.push(d);
    picker.replaceChildren(...WD.map((w) => h('span', {}, w)), ...days.map((d) => {
      return h('button', { className: `${d === date ? 'on' : ''} ${taken.has(d) ? 'has' : ''} ${free.includes(d) ? '' : 'off'} ${d === today ? 'now' : ''}`, disabled: !free.includes(d),
        'aria-label': nice(d), 'aria-pressed': String(d === date), onclick: () => { if (taken.has(d)) { location.hash = `#day/${d}`; return; } date = d; paintDays(); } },
        h('i', {}, taken.has(d) ? '✓' : String(Number(d.slice(8)))));
    }));
  };
  if (!old) paintDays();

  const save = guard(async () => {
    const d = date;
    if (!old) {
      const p = L.dateProblem(d, L.localToday()); if (p) throw new Error(p);
      if (all.some((e) => e.date === d)) throw new Error('За этот день запись уже есть, открой её в календаре');
    }
    if (L.RULES.photoRequired && !img) throw new Error('Нужно фото');
    await db.save({ date: d, note: note.value.trim(), photoId: fresh ? Date.now() : (old?.photoId ?? 0), updatedAt: Date.now(), deleted: false }, fresh);
    autoSync(true);
    toast('Записано ✓'); location.hash = '#home';
  });
  const pick = async (f) => { fresh = img = await shrink(f); paint(); };
  // Большое поле: нажал и снимаешь, на готовом фото — переснимаешь.
  const shot = filePicker('', { accept: 'image/*', capture: 'environment', 'aria-label': 'Снять фото тренировки' }, pick);
  const shotInput = shot.querySelector('input');
  const paint = () => {
    shot.className = `file shot ${img ? 'has' : ''}`;
    shot.replaceChildren(...(img ? [h('img', { className: 'photo', src: img, alt: 'Фото тренировки' }), h('small', {}, 'Переснять')]
      : ['Сфотографировать']), shotInput);
  };
  paint();

  return [
    back(title),
    h('section', { className: 'card' }, shot, filePicker(img ? 'Заменить из галереи' : 'Выбрать из галереи', { accept: 'image/*' }, pick),
      !old && picker, note),
    h('button', { className: 'main', onclick: save }, 'Сохранить'),
    old && h('button', { className: 'bad', onclick: guard(async () => {
      if (!(await ask('Удалить эту тренировку вместе с фото?', 'Удалить'))) return;
      await db.remove(date); autoSync(true); toast('Удалено'); location.hash = '#home';
    }) }, 'Удалить тренировку'),
  ];
}

// ---- Битвы ----
async function battles() {
  const cfg = await db.meta('sync');
  return cfg ? D.battles(await db.duels(), (await db.meta('friend'))?.duels ?? [], cfg.role, Date.now()) : [];
}
// Сутки вышли: отмечаем, что моих подходов больше не будет. После этого итог окончательный.
async function settle() {
  const over = (await battles()).filter((b) => b.state === 'waiting' && !b.closed);
  for (const b of over) await db.putDuel(b.id, () => ({ kind: b.kind, closed: true }));
  return over.length > 0;
}
const left = (ms) => { const m = Math.max(1, Math.ceil(ms / 60000)); return m < 60 ? `${m} мин` : `${Math.floor(m / 60)} ч ${m % 60} мин`; };
const call = (kind) => shareText(`Вызываю на ${D.KINDS[kind].toLowerCase()}! Сутки, у кого больше. Принимай в приложении «Спорт»`, 'Вызов скопирован');

// Ввод подхода: числом или камерой.
function setInput(kind, add) {
  const input = h('input', { type: 'text', inputMode: 'numeric', maxLength: 4, 'aria-label': `${D.KINDS[kind]}: подход`, placeholder: '0' });
  const send = guard(async () => {
    const n = Number(input.value.trim());
    if (!Number.isInteger(n) || n < 1 || n > 1000) throw new Error('Нужно число от 1 до 1000');
    await add(n, () => { input.value = ''; });
  });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') send(); });
  return [h('div', { className: 'two add' }, input, h('button', { className: 'main', onclick: send }, 'Добавить')),
    h('button', { onclick: guard(async (e) => {
      const btn = e.currentTarget; btn.disabled = true;
      try {
        // Звук включаем сразу по нажатию: позже айфон его не разрешит.
        const Audio = globalThis.AudioContext ?? globalThis.webkitAudioContext;
        const audio = Audio && new Audio();
        audio?.resume().catch(() => {});
        let n;
        try { n = await (await import('./camera.js')).countReps(h, kind, audio); } finally { audio?.close().catch(() => {}); }
        if (n) { input.value = String(n); input.focus(); }
      } finally { btn.disabled = false; }
    }) }, 'Камера')];
}

// Новая победа: точка на вкладке, а при заходе в «Битвы» — заливка. Сколько побед уже видели, помнит телефон.
async function freshWin(list, seen) {
  const all = D.wins(list), was = await db.meta('wins');
  if (was === undefined || (seen && was !== all.length)) await db.setMeta('wins', all.length);
  return was !== undefined && all.length > was ? all[0] : null;
}

// Упражнение: вызов и трофеи за победы в нём. Трофеи листаются вбок.
function kindCard(kind, won, invite) {
  const shelf = won.length > 0 && h('div', { className: 'shelf', 'data-kind': kind }, won.map((b) => h('div', { className: 'trophy' },
    h('div', { className: 'month' }, h('b', {}, String(b.my)), h('span', { className: 'dim' }, new Date(b.startAt).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' }))), bell(kind, b.my))));
  return h('section', { className: 'card' }, h('div', { className: 'kind' }, h('h2', {}, D.KINDS[kind], won.length > 0 && h('span', {}, ` ★ ${won.length}`)), invite), shelf);
}

async function duelsView() {
  const cfg = await db.meta('sync');
  const friend = await db.meta('friend');
  const my = (await db.meta('name')) || 'Я';
  const list = await battles();
  if (!cfg || !friend) return [h('h1', {}, 'Битвы'), h('button', { onclick: () => { location.hash = '#more'; } }, 'Подключить друга')];
  const his = friend.name || 'Друг';
  const change = (b, fn) => guard(async () => { await db.putDuel(b.id, (d) => ({ kind: b.kind, ...fn(d) })); await render(true); autoSync(true); });
  const head = (b, note) => h('div', { className: 'month' }, h('h2', {}, D.KINDS[b.kind]), h('span', { className: 'tally' }, note));
  const score = (b) => board(`duel-${b.id}`, { a: b.my, b: b.his, names: [my, his], soft: reps(b.my, b.his), small: true, flood: true });

  const live = list.filter((b) => ['incoming', 'outgoing', 'active', 'waiting'].includes(b.state));
  // Идущие битвы первыми: их табло встаёт в самый верх экрана.
  const playing = (b) => ['active', 'waiting'].includes(b.state);
  live.sort((x, y) => playing(y) - playing(x));
  const won = D.wins(list);
  const win = await freshWin(list, true);
  if (win) victory(win.kind, win.my);
  // Табло одно на все перерисовки. Ниже нельзя ждать: старый экран остался бы без табло, и прокрутка прыгнула бы.
  const cards = live.map((b) => {
    if (b.state === 'incoming') {
      return h('section', { className: 'card' }, head(b, `вызов: ${his}`), h('div', { className: 'two' },
        h('button', { onclick: change(b, () => ({ declined: true })) }, 'Отказаться'),
        h('button', { className: 'main', onclick: change(b, () => ({ acceptedAt: Date.now() })) }, 'Принять')));
    }
    if (b.state === 'outgoing') {
      return h('section', { className: 'card' }, head(b, 'ждём ответа'), h('div', { className: 'two' },
        h('button', { className: 'bad', onclick: change(b, () => ({ cancelled: true })) }, 'Отменить'),
        h('button', { onclick: guard(() => call(b.kind)) }, 'Напомнить')));
    }
    if (b.state === 'waiting') return h('section', { className: 'card' }, score(b), head(b, 'ждём итог'));
    return h('section', { className: 'card' }, score(b), head(b, `ещё ${left(b.endAt - Date.now())}`),
      setInput(b.kind, async (n, clear) => {
        if (Date.now() >= b.endAt) { await render(); throw new Error('Битва окончена'); }
        clear();
        await change(b, (d) => ({ sets: [...(d?.sets ?? []), { at: Math.max(Date.now(), b.startAt), n }] }))();
      }),
      b.sets.length > 0 && h('div', { className: 'chips' }, b.sets.map((s) => h('button', { onclick: guard(async () => {
        if (!(await ask(`Убрать подход ${s.n}?`, 'Убрать'))) return;
        await change(b, (d) => { const i = d.sets.findIndex((x) => x.at === s.at && x.n === s.n); return { sets: d.sets.filter((_, k) => k !== i) }; })();
      }) }, `+${s.n}`))));
  });

  const invite = (kind) => !live.some((b) => b.kind === kind && b.state !== 'waiting') && h('button', { 'aria-label': `Позвать: ${D.KINDS[kind].toLowerCase()}`, onclick: guard(async () => {
    await db.putDuel(`${Date.now()}-${cfg.role}`, () => ({ kind }));
    autoSync(true); await render(true); await call(kind);
  }) }, 'Позвать');
  const past = list.filter((b) => b.state === 'done' || b.state === 'declined').slice(0, 5);
  return [
    !(live[0] && playing(live[0])) && h('h1', {}, 'Битвы'), ...cards,
    ...Object.keys(D.KINDS).map((kind) => kindCard(kind, won.filter((b) => b.kind === kind), invite(kind))),
    past.length > 0 && h('section', { className: 'card' }, past.map((b) => h('div', { className: 'month' },
      h('span', {}, `${D.KINDS[b.kind]}, ${new Date(b.startAt || b.invitedAt).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })}`),
      h('span', { className: 'tally' }, b.state === 'declined' ? 'отказ' : [h('b', {}, String(b.my)), ' : ', h('b', {}, String(b.his))])))),
  ];
}

async function exportFile(withPhotos) {
  const data = { app: 'sport-tracker', version: 1, name: (await db.meta('name')) || '', exportedAt: new Date().toISOString(),
    entries: await db.entries(), duels: await db.duels(), reps: await db.reps(), diary: await db.allDays(), photos: withPhotos ? await db.allPhotos() : {} };
  const name = `sport-${L.localToday()}${withPhotos ? '' : '-без-фото'}.json`;
  const file = new File([JSON.stringify(data)], name, { type: 'application/json' });
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const url = URL.createObjectURL(file);
  h('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

const when = (t) => new Date(t).toLocaleString('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
async function syncLine() {
  if (!(await db.meta('sync'))) return 'Синхронизация не настроена';
  const s = await db.meta('syncState');
  if (s?.error) return s.error;
  return s?.at ? `Обновлено ${when(s.at)}` : 'Ещё не синхронизировано';
}

// На главном экране синхронизация напоминает о себе, только если сломалась.
async function syncProblem() {
  return (await db.meta('sync')) && (await db.meta('syncState'))?.error ? h('p', { className: 'dim' }, await syncLine()) : null;
}

// Сама, без кнопок: при открытии (не чаще раза в минуту) и после каждого изменения.
async function autoSync(force = false, pause = 60000) {
  try {
    const over = await settle();
    const s = await db.meta('syncState');
    if (!force && !over && s?.at && !s.error && Date.now() - s.at < pause) return;
    if (!(await sync())) return;
    if (await settle()) await sync();
  } catch (e) { if (!(e instanceof Offline)) { console.error(e); toast(e.message); } }
  // Открытую форму не трогаем, чтобы не стереть введённое.
  if (['', 'home', 'report', 'duels', 'diary'].includes(location.hash.slice(1).split('/')[0])) render(true);
}

const field = (label, props) => { const i = h('input', { autocomplete: 'off', autocapitalize: 'off', spellcheck: false, ...props }); return [h('label', { className: 'f' }, label, i), i]; };

async function shareText(text, done) {
  if (matchMedia('(pointer: coarse)').matches && navigator.share) {
    try { await navigator.share({ text }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  await navigator.clipboard.writeText(text); toast(done);
}

async function syncCard() {
  const cfg = await db.meta('sync');
  const box = (...kids) => h('section', { className: 'card' }, h('h2', {}, 'Синхронизация'), ...kids);
  const start = async (c) => {
    toast('Подключаюсь…'); await connect(c); await render();
    await sync(); toast('Готово, всё синхронизировано ✓'); await render();
  };
  if (cfg) {
    const [ft, friendToken] = field('Отдельный ключ для друга', { type: 'password' });
    return box(h('p', { className: 'dim' }, await syncLine()),
      h('button', { onclick: guard(async () => { toast('Синхронизирую…'); try { await sync(); toast('Готово ✓'); } finally { await render(); } }) }, 'Синхронизировать сейчас'),
      cfg.role === 'a' && h('details', {}, h('summary', {}, (await db.meta('friend')) ? 'Подключить друга заново' : 'Подключить друга'), h('div', { className: 'in' },
        ft,
        h('button', { onclick: guard(async () => {
          const c = { repo: cfg.repo, token: friendToken.value.trim(), role: 'b' };
          if (c.token === cfg.token) throw new Error('Это твой ключ. Другу нужен отдельный');
          await check(c); await shareText(makeCode(c), 'Код скопирован. Отправь его другу лично');
        }) }, 'Создать код для друга'))));
  }
  // На iPhone у Safari и у приложения с иконки разная память.
  if (/iPhone|iPad/.test(navigator.userAgent) && !navigator.standalone) {
    return box(h('p', {}, '«Поделиться» → «На экран “Домой”», затем открой с иконки'));
  }
  const [cl, code] = field('Код подключения', {});
  const [rl, repo] = field('Репозиторий: имя/репозиторий', {});
  const [tl, token] = field('Ключ доступа', { type: 'password' });
  return box(cl, h('button', { onclick: guard(() => start(readCode(code.value))) }, 'Подключиться'),
    h('details', {}, h('summary', {}, 'Я настраиваю первый телефон'), h('div', { className: 'in' }, rl, tl,
      h('button', { onclick: guard(() => start({ repo: repo.value.trim(), token: token.value.trim(), role: 'a' })) }, 'Подключить мой телефон'))));
}

async function more() {
  const name = h('input', { maxLength: 30, value: (await db.meta('name')) ?? '', onchange: guard(async () => { await db.setMeta('name', name.value.trim()); autoSync(true); toast('Имя сохранено'); }) });
  const json = { accept: '.json,application/json' };
  const synced = !!(await db.meta('sync'));
  return [
    h('h1', {}, 'Данные'),
    h('section', { className: 'card' }, h('label', { className: 'f' }, 'Моё имя', name)),
    h('section', { className: 'card' }, h('div', { className: 'themes', role: 'group', 'aria-label': 'Цвета' }, Object.entries(THEMES).map(([k, t]) =>
      h('button', { 'aria-label': t, 'aria-pressed': String(document.documentElement.dataset.theme === k), onclick: (e) => {
        setTheme(k); [...e.currentTarget.parentNode.children].forEach((b) => b.setAttribute('aria-pressed', String(b === e.currentTarget)));
      } }, h('i', { 'data-theme': k }))))),
    await syncCard(),
    h('section', { className: 'card' }, h('details', {}, h('summary', {}, synced ? 'Копия и отключение' : 'Копия'), h('div', { className: 'in' },
      h('button', { onclick: guard(() => exportFile(true)) }, 'Сохранить всё с фото'),
      h('button', { onclick: guard(() => exportFile(false)) }, 'Сохранить без фото'),
      filePicker('Восстановить из копии', json, async (f) => {
        const d = L.parseBackup(await f.text());
        if (!(await ask(`Добавить в мои записи данные из файла${d.name ? ` («${d.name}»)` : ''}?`, 'Добавить'))) return;
        toast(`Восстановлено записей: ${await db.restore(d)}`); await db.mergeDuels(d.duels); await db.mergeReps(d.reps); await db.mergeDays(d.diary); autoSync(true);
      }),
      synced && h('button', { className: 'bad', onclick: guard(async () => {
        if (!(await ask('Отключить синхронизацию? Записи в телефоне останутся.', 'Отключить'))) return;
        await db.setMeta('sync', null); await db.setMeta('syncState', null); await render();
      }) }, 'Отключить синхронизацию')))),
  ];
}

const diary = diaryScreens({ h, ask, guard, render: (q) => render(q), autoSync, period, nice, MONTHS });
const routes = { home, duels: duelsView, diary: diary.diary, report, more, day, date: dateView, friend: friendDay };
// Перерисовки идут по очереди: табло одно, и начатая вторая забрала бы его у первой. Лишние в очереди пропускаются.
let run = 0, turn = Promise.resolve(), toTop = false, seenY = 0;
addEventListener('scroll', () => { seenY = scrollY; }, { passive: true });
async function render(quiet) {
  const id = ++run, name = location.hash.slice(1).split('/')[0];
  trace(routes[name] ? name : 'home'); // сразу: до отрисовки очередь может и не дойти
  if (quiet !== true) toTop = true;
  const mine = turn.then(() => draw(id));
  turn = mine.catch(() => {});
  await mine;
  if (id !== run) await turn;
}
async function draw(id) {
  if (id !== run) return;
  const [name, ...args] = location.hash.slice(1).split('/');
  const key = routes[name] ? name : 'home';
  // Обновление само по себе не должно стирать то, что сейчас вводят.
  if (!toTop && (document.querySelector('dialog[open]') || (screen.contains(document.activeElement) && document.activeElement.value))) return;
  const from = location.hash;
  try {
    // Экран перерисовывается и сам, а ряды трофеев остаются там, до куда долистали.
    const at = [...screen.querySelectorAll('.shelf')].map((s) => [s.dataset.kind, s.scrollLeft]);
    const nodes = await routes[key](...args);
    if (location.hash !== from) return; // уже ушли на другой экран, его нарисует следующая
    // Табло уже в новом экране. Спросить сейчас размеры или прокрутку — браузер пересчитает старый без табло и сдвинет его.
    const y = toTop ? 0 : seenY, top = toTop; toTop = false;
    screen.replaceChildren(...nodes.filter(Boolean));
    screen.querySelectorAll('textarea').forEach((t) => t.grow?.());
    for (const [kind, x] of at) { const s = screen.querySelector(`.shelf[data-kind=${kind}]`); if (s) s.scrollLeft = x; }
    if (top || Math.abs(scrollY - y) > 60) scrollTo(0, y); // мелкая разница — палец ещё ведёт экран, не мешаем
    seenY = scrollY;
  } catch (e) { console.error(e); screen.replaceChildren(h('p', {}, 'Не удалось открыть данные. Перезапусти приложение.')); }
  const tab = { day: 'home', date: 'report', friend: 'report' }[key] ?? key;
  document.querySelectorAll('#tabs button').forEach((a) => { const on = a.dataset.to === `#${tab}`; a.classList.toggle('on', on); if (on) document.querySelector('#tab span').textContent = a.textContent; });
  const list = await battles();
  const wait = list.some((b) => ['incoming', 'active'].includes(b.state)) || (await freshWin(list)) !== null;
  document.querySelector('#tabs [data-to="#duels"]').classList.toggle('dot', wait);
  document.querySelector('#tabs [data-to="#diary"]').classList.toggle('dot', await diary.fresh());
}
// Меню: внизу текущий раздел, остальные выезжают. Нажал и выбрал, или одним движением: нажал, довёл, отпустил.
{
  const nav = document.querySelector('nav'), tab = document.querySelector('#tab'), tabs = document.querySelector('#tabs'), shade = document.querySelector('#shade');
  let held = false, fresh = false, hot = null;
  const isOpen = () => nav.classList.contains('open');
  const light = (a) => { if (a === hot) return; hot?.classList.remove('hot'); hot = a; if (a) { a.classList.add('hot'); navigator.vibrate?.(6); } };
  const set = (v) => { nav.classList.toggle('open', v); shade.classList.toggle('on', v); tab.setAttribute('aria-expanded', String(v)); if (!v) light(null); };
  // Строку считаем по месту, где она встанет: пока меню едет, под пальцем может быть чужая.
  const under = (e) => { const a = tabs.querySelectorAll('button:not(.on)'), k = Math.floor((tab.getBoundingClientRect().top - e.clientY) / 60); return k < 0 ? null : a[k] ?? null; };
  const down = (e) => {
    if (!e.isPrimary || e.button) return;
    held = true; e.currentTarget.setPointerCapture(e.pointerId);
    if (e.currentTarget === tab) { fresh = !isOpen(); if (fresh) set(true); } else { fresh = false; light(under(e)); }
  };
  const move = (e) => { if (held) light(under(e)); };
  const up = (e) => {
    if (!held) return;
    held = false;
    const a = e.type === 'pointerup' ? under(e) : null;
    if (a) { set(false); location.hash = a.dataset.to; } else if (!fresh) set(false); else light(null);
  };
  for (const el of [tab, tabs]) { el.addEventListener('pointerdown', down); el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up); }
  // Палец уже обработан выше. detail === 0 — нажатие с клавиатуры или из экранного диктора.
  tab.addEventListener('click', (e) => { if (!e.detail) set(!isOpen()); });
  tabs.addEventListener('click', (e) => { const to = e.target.dataset.to; if (!e.detail && to) { set(false); location.hash = to; } });
  shade.addEventListener('click', () => set(false));
  addEventListener('hashchange', () => set(false));
  addEventListener('keydown', (e) => { if (e.key === 'Escape') set(false); });
}
// Айфон может пропустить запрет зума в разметке.
addEventListener('gesturestart', (e) => e.preventDefault());
// Долгое нажатие не должно «поднимать» фото или кнопку, как на сайте.
addEventListener('dragstart', (e) => e.preventDefault());
// Меню браузера при долгом нажатии оставляем только в полях ввода.
addEventListener('contextmenu', (e) => { if (!e.target.closest('input, textarea')) e.preventDefault(); });
addEventListener('hashchange', () => { render(); if (['#duels', '#diary'].includes(location.hash)) autoSync(false, 15000); });
// Пока битва на экране, раз в минуту обновляем счёт и остаток времени.
setInterval(() => { if (!document.hidden && location.hash === '#duels') { render(true); autoSync(true); } }, 60000);
// Телефон мог проспать полночь: обновляем главный экран при возвращении.
document.addEventListener('visibilitychange', () => { if (document.hidden) return; if (['', '#home', '#duels', '#diary'].includes(location.hash)) render(true); autoSync(); });
addEventListener('online', () => autoSync(true));
document.querySelector('nav').append(h('small', {}, VERSION));
render().then(() => autoSync());
navigator.storage?.persist?.();
navigator.serviceWorker?.register('sw.js').catch(console.error);
