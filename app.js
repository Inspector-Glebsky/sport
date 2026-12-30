import * as L from './logic.js';
import * as db from './db.js';
import * as D from './duels.js';
import { sync, connect, check, makeCode, readCode, Offline } from './sync.js';

const VERSION = '1.12'; // та же, что в sw.js: publish.sh это проверяет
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

async function home() {
  const today = L.localToday();
  const mine = await db.entries();
  const friend = await db.meta('friend');
  const me = L.summary(mine, today);
  const him = friend && L.summary(friend.entries, today);
  const dates = new Set(L.activeDates(mine, today));
  const mon = L.weekStart(today);
  const done = me.week >= L.RULES.weekMax;
  const myName = (await db.meta('name')) || 'Я';
  const col = (name, s) => h('div', {}, h('b', {}, s ? String(s.year) : '–'), h('span', {}, name));
  return [
    h('section', { className: 'card' },
      h('div', { className: 'score' }, col(myName, me), col(friend?.name || 'Друг', him)),
      today < L.RULES.start && h('p', { className: 'dim', style: 'text-align:center' }, 'Старт 1 января'),
      await syncProblem()),
    h('section', { className: 'card' },
      h('h1', {}, done ? 'Неделя закрыта ✓' : `На этой неделе ${me.week} из ${L.RULES.weekMax}`),
      h('div', { className: 'week' }, WD.map((w, i) => {
        const d = L.addDays(mon, i);
        return h('div', { className: `${dates.has(d) ? 'on' : ''} ${d === today ? 'now' : ''}` }, w,
          h('i', {}, dates.has(d) ? '✓' : String(Number(d.slice(8)))));
      }))),
    ...(await battles()).filter((b) => b.state === 'incoming').map((b) => h('button', { onclick: () => { location.hash = '#duels'; } }, `Вызов: ${D.KINDS[b.kind].toLowerCase()}`)),
    h('button', { className: dates.has(today) ? '' : 'main', onclick: () => { location.hash = `#day/${today}`; } },
      dates.has(today) ? 'Изменить сегодняшнюю тренировку' : 'Отметить тренировку'),
    await feed(mine, friend, myName),
  ];
}

// Месяцы от текущего к январю: свежее сверху, будущие не показываем.
function calendar(entries, year, today, open, tally) {
  const active = new Set(L.activeDates(entries, today));
  const counted = new Set(L.countedDates(entries, year, today));
  return h('div', { className: 'months' }, MONTHS.map((name, m) => {
    if (m > 0 && `${year}-${String(m + 1).padStart(2, '0')}` > today.slice(0, 7)) return null;
    const first = `${year}-${String(m + 1).padStart(2, '0')}-01`;
    const len = new Date(Date.UTC(year, m + 1, 0)).getUTCDate();
    return h('div', { id: `m${m}` }, h('div', { className: 'month' }, h('h2', {}, name), tally(first.slice(0, 7))), h('div', { className: 'days' },
      Array.from({ length: L.weekday(first) }, () => h('span', { style: 'background:none' })),
      Array.from({ length: len }, (_, i) => {
        const d = L.addDays(first, i);
        if (!active.has(d)) return h('span', {}, String(i + 1));
        return h('button', { className: counted.has(d) ? 'on' : 'extra', 'aria-label': nice(d), onclick: () => open(d) }, String(i + 1));
      })));
  }).filter(Boolean).reverse());
}

// Весь год на одном экране. Нажатие на месяц открывает его крупно.
function overview(entries, year, today, open) {
  const active = new Set(L.activeDates(entries, today));
  const counted = new Set(L.countedDates(entries, year, today));
  return h('div', { className: 'all' }, MONTHS.map((name, m) => {
    const first = `${year}-${String(m + 1).padStart(2, '0')}-01`;
    const len = new Date(Date.UTC(year, m + 1, 0)).getUTCDate();
    return h('button', { onclick: () => open(m) }, name, h('span', { className: 'grid' },
      Array.from({ length: L.weekday(first) }, () => h('i', { className: 'none' })),
      Array.from({ length: len }, (_, i) => {
        const d = L.addDays(first, i);
        return h('i', { className: `${counted.has(d) ? 'on' : active.has(d) ? 'extra' : ''} ${d === today ? 'now' : ''}` });
      })));
  }));
}

let jump = null; // месяц, к которому прокрутить после обзора
async function yearView(arg, view) {
  const today = L.localToday();
  const friend = await db.meta('friend');
  const who = arg === 'friend' && friend ? 'friend' : 'me';
  const all = view === 'all';
  const entries = who === 'me' ? await db.entries() : friend.entries;
  const year = Math.max(Number(today.slice(0, 4)), 2027);
  const mine = L.countedDates(await db.entries(), year, today);
  const his = friend && L.countedDates(friend.entries, year, today);
  const count = (days, prefix) => days.filter((d) => d.startsWith(prefix)).length;
  const tally = (prefix) => h('span', { className: 'tally' }, 'я ', h('b', {}, String(count(mine, prefix))), his && ` · ${friend.name || 'друг'} `, his && h('b', {}, String(count(his, prefix))));
  const early = L.activeDates(entries, today).filter((d) => d < L.RULES.start);
  const open = (d) => { location.hash = who === 'me' ? `#day/${d}` : `#friend/${d}`; };
  return [
    h('div', { className: 'month' }, h('h1', {}, `${year} год`), tally(`${year}-`)),
    friend && h('div', { className: 'two' },
      h('button', { 'aria-pressed': String(who === 'me'), onclick: () => { location.hash = all ? '#year/me/all' : '#year'; } }, 'Я'),
      h('button', { 'aria-pressed': String(who === 'friend'), onclick: () => { location.hash = all ? '#year/friend/all' : '#year/friend'; } }, friend.name || 'Друг')),
    h('button', { onclick: () => { location.hash = all ? `#year/${who}` : `#year/${who}/all`; } }, all ? 'По месяцам' : 'Весь год'),
    h('section', { className: `card ${who === 'friend' ? 'him' : ''}` }, all
      ? overview(entries, year, today, (m) => { jump = m; location.hash = `#year/${who}`; }) : calendar(entries, year, today, open, tally)),
    !all && early.length > 0 && h('section', { className: 'card' }, h('h2', {}, 'До начала счёта'),
      early.map((d) => h('button', { onclick: () => open(d) }, nice(d)))),
  ];
}

async function friendDay(date) {
  const e = (await db.meta('friend'))?.entries.find((x) => x.date === date && !x.deleted);
  if (!e) return [h('h1', {}, 'Записи нет')];
  const img = await db.photo(date, 'friend');
  return [h('h1', {}, nice(date)), h('section', { className: 'card' },
    img ? h('img', { className: 'photo', src: img, alt: 'Фото друга' }) : h('p', { className: 'dim' }, 'Фото нет'),
    e.note && h('p', {}, e.note))];
}

async function day(date) {
  const today = L.localToday();
  if (!L.isDate(date)) date = today;
  const all = (await db.entries()).filter((e) => !e.deleted);
  const old = all.find((e) => e.date === date);
  let img = await db.photo(date);
  let fresh = null;

  const note = h('textarea', { rows: 2, maxLength: 500, placeholder: 'Заметка', 'aria-label': 'Заметка', value: old?.note ?? '' });
  // Поле само растёт под текст.
  const grow = () => { note.style.height = 'auto'; note.style.height = `${note.scrollHeight + 2}px`; };
  note.addEventListener('input', grow);
  requestAnimationFrame(grow);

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
    title,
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
const call = (kind) => shareText(`Вызываю на ${D.KINDS[kind].toLowerCase()}! Сутки, у кого больше. Принимай в приложении «Три в неделю»`, 'Вызов скопирован');

// Ввод подхода: числом или камерой. Один и тот же в битве и в рейтинге.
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

let ratingKind = null; // какое упражнение раскрыто
async function ratingCard(list, friend, my, his) {
  const mine = await db.reps();
  const change = async (fn) => { await fn(); await render(true); autoSync(true); };
  return h('section', { className: 'card rating' },
    h('div', { className: 'month' }, h('h2', {}, 'Рейтинг'), h('span', { className: 'tally' }, h('b', {}, my), friend && [' : ', h('b', {}, his)])),
    D.totals(mine, friend?.reps ?? [], list).map((r) => {
      const open = ratingKind === r.kind;
      const today = mine.filter((x) => x.kind === r.kind && !x.deleted && new Date(x.at).toDateString() === new Date().toDateString());
      return [
        h('button', { className: 'month', 'aria-expanded': String(open), onclick: guard(async () => { ratingKind = open ? null : r.kind; await render(true); }) },
          h('span', {}, D.KINDS[r.kind]), h('span', { className: 'tally' }, h('b', {}, String(r.my)), friend && [' : ', h('b', {}, String(r.his))])),
        open && h('div', { className: 'in' }, setInput(r.kind, async (n, clear) => { clear(); await change(() => db.addReps(r.kind, n)); }),
          today.length > 0 && h('div', { className: 'chips' }, today.map((s) => h('button', { onclick: guard(async () => {
            if (await ask(`Убрать подход ${s.n}?`, 'Убрать')) await change(() => db.removeReps(s.at));
          }) }, `+${s.n}`)))),
      ];
    }));
}

async function duelsView() {
  const cfg = await db.meta('sync');
  const friend = await db.meta('friend');
  const my = (await db.meta('name')) || 'Я';
  const list = await battles();
  if (!cfg || !friend) return [h('h1', {}, 'Битвы'), h('button', { onclick: () => { location.hash = '#more'; } }, 'Подключить друга'), await ratingCard(list, null, my)];
  const his = friend.name || 'Друг';
  const change = (b, fn) => guard(async () => { await db.putDuel(b.id, (d) => ({ kind: b.kind, ...fn(d) })); await render(true); autoSync(true); });
  const head = (b, note) => h('div', { className: 'month' }, h('h2', {}, D.KINDS[b.kind]), h('span', { className: 'tally' }, note));
  const score = (b) => h('div', { className: 'score small' }, h('div', {}, h('b', {}, String(b.my)), h('span', {}, my)), h('div', {}, h('b', {}, String(b.his)), h('span', {}, his)));

  const live = list.filter((b) => ['incoming', 'outgoing', 'active', 'waiting'].includes(b.state));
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
    if (b.state === 'waiting') return h('section', { className: 'card' }, head(b, 'ждём итог'), score(b));
    return h('section', { className: 'card' }, head(b, `ещё ${left(b.endAt - Date.now())}`), score(b),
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

  const free = Object.keys(D.KINDS).filter((k) => !live.some((b) => b.kind === k && b.state !== 'waiting'));
  const past = list.filter((b) => b.state === 'done' || b.state === 'declined').slice(0, 5);
  const cups = D.trophies(list);
  return [
    h('h1', {}, 'Битвы'), ...cards, await ratingCard(list, friend, my, his),
    free.length > 0 && h('section', { className: 'card' }, h('h2', {}, 'Позвать'), free.map((kind) => h('button', { onclick: guard(async () => {
      await db.putDuel(`${Date.now()}-${cfg.role}`, () => ({ kind }));
      autoSync(true); await render(true); await call(kind);
    }) }, D.KINDS[kind]))),
    cups.length > 0 && h('section', { className: 'card' }, h('h2', {}, 'Трофеи'), cups.map((t) => {
      const days = t.days.slice(-8);
      return h('div', {}, h('div', { className: 'month' }, h('span', {}, D.KINDS[t.kind]), h('span', { className: 'tally' }, h('b', {}, `★ ${t.cups}`), ` · рекорд ${t.best}`)),
        h('div', { className: 'bars', role: 'img', 'aria-label': `Мои битвы: ${days.map((d) => d.n).join(', ')}` },
          days.map((d) => h('i', { className: d.won ? 'won' : '', style: `height:${t.best ? Math.round((d.n / t.best) * 100) : 0}%` }))));
    })),
    past.length > 0 && h('section', { className: 'card' }, past.map((b) => h('div', { className: 'month' },
      h('span', {}, `${D.KINDS[b.kind]}, ${new Date(b.startAt || b.invitedAt).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })}`),
      h('span', { className: 'tally' }, b.state === 'declined' ? 'отказ' : `${b.my} : ${b.his}${D.cup(b) ? ' ★' : ''}`)))),
  ];
}

async function exportFile(withPhotos) {
  const data = { app: 'sport-tracker', version: 1, name: (await db.meta('name')) || '', exportedAt: new Date().toISOString(),
    entries: await db.entries(), duels: await db.duels(), reps: await db.reps(), photos: withPhotos ? await db.allPhotos() : {} };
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
  return (await db.meta('sync')) && (await db.meta('syncState'))?.error ? h('p', { className: 'dim', style: 'text-align:center' }, await syncLine()) : null;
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
  if (['', 'home', 'year', 'duels'].includes(location.hash.slice(1).split('/')[0])) render(true);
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
    h('section', { className: 'card' }, h('div', { className: 'themes', role: 'group', 'aria-label': 'Тема' }, Object.entries(THEMES).map(([k, t]) =>
      h('button', { 'aria-pressed': String(document.documentElement.dataset.theme === k), onclick: (e) => {
        setTheme(k); [...e.currentTarget.parentNode.children].forEach((b) => b.setAttribute('aria-pressed', String(b === e.currentTarget)));
      } }, h('i', { 'data-theme': k }), t)))),
    await syncCard(),
    h('section', { className: 'card' }, h('details', {}, h('summary', {}, synced ? 'Копия и отключение' : 'Копия'), h('div', { className: 'in' },
      h('button', { onclick: guard(() => exportFile(true)) }, 'Сохранить всё с фото'),
      h('button', { onclick: guard(() => exportFile(false)) }, 'Сохранить без фото'),
      filePicker('Восстановить из копии', json, async (f) => {
        const d = L.parseBackup(await f.text());
        if (!(await ask(`Добавить в мои записи данные из файла${d.name ? ` («${d.name}»)` : ''}?`, 'Добавить'))) return;
        toast(`Восстановлено записей: ${await db.restore(d)}`); await db.mergeDuels(d.duels); await db.mergeReps(d.reps); autoSync(true);
      }),
      synced && h('button', { className: 'bad', onclick: guard(async () => {
        if (!(await ask('Отключить синхронизацию? Записи в телефоне останутся.', 'Отключить'))) return;
        await db.setMeta('sync', null); await db.setMeta('syncState', null); await render();
      }) }, 'Отключить синхронизацию')))),
  ];
}

const routes = { home, duels: duelsView, year: yearView, more, day, friend: friendDay };
let run = 0;
async function render(quiet) {
  const [name, ...args] = location.hash.slice(1).split('/');
  const key = routes[name] ? name : 'home';
  // Обновление само по себе не должно стирать то, что сейчас вводят.
  if (quiet === true && (document.querySelector('dialog[open]') || (screen.contains(document.activeElement) && document.activeElement.value))) return;
  const id = ++run;
  try {
    const nodes = await routes[key](...args);
    if (id !== run) return;
    screen.replaceChildren(...nodes.filter(Boolean));
  } catch (e) { console.error(e); screen.replaceChildren(h('p', {}, 'Не удалось открыть данные. Перезапусти приложение.')); }
  if (quiet !== true) scrollTo(0, 0);
  if (jump !== null) { document.getElementById(`m${jump}`)?.scrollIntoView(); jump = null; }
  const tab = { day: 'home', friend: 'year' }[key] ?? key;
  document.querySelectorAll('nav a').forEach((a) => a.classList.toggle('on', a.hash === `#${tab}`));
  const wait = (await battles()).some((b) => ['incoming', 'active'].includes(b.state));
  document.querySelector('nav a[href="#duels"]').classList.toggle('dot', wait);
}
// Айфон может пропустить запрет зума в разметке.
addEventListener('gesturestart', (e) => e.preventDefault());
// Меню браузера при долгом нажатии оставляем только в полях ввода.
addEventListener('contextmenu', (e) => { if (!e.target.closest('input, textarea')) e.preventDefault(); });
addEventListener('hashchange', () => { render(); if (location.hash === '#duels') autoSync(false, 15000); });
// Пока битва на экране, раз в минуту обновляем счёт и остаток времени.
setInterval(() => { if (!document.hidden && location.hash === '#duels') { render(true); autoSync(true); } }, 60000);
// Телефон мог проспать полночь: обновляем главный экран при возвращении.
document.addEventListener('visibilitychange', () => { if (document.hidden) return; if (['', '#home', '#duels'].includes(location.hash)) render(true); autoSync(); });
addEventListener('online', () => autoSync(true));
document.querySelector('nav').append(h('small', {}, VERSION));
render().then(() => autoSync());
navigator.storage?.persist?.();
navigator.serviceWorker?.register('sw.js').catch(console.error);
