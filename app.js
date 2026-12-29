import * as L from './logic.js';
import * as db from './db.js';
import { sync, connect, check, makeCode, readCode, Offline } from './sync.js';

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
  el.append(...kids.flat().filter((x) => x !== null && x !== undefined && x !== false));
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
      h('span', {}, h('b', {}, his ? friend.name || 'Друг' : myName), h('span', { className: 'dim' }, `${shortDay(e.date)}, ${e.place === 'gym' ? 'зал' : 'дом'}`),
        (e.note || e.exercises.length > 0) && h('em', {}, e.note || e.exercises.map((x) => x.name).join(', '))));
  }));
  return h('section', { className: 'card' }, h('h2', {}, 'Последние тренировки'),
    posts.length ? posts : h('p', { className: 'dim' }, 'Здесь появятся тренировки с фото, твои и друга.'));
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
      h('p', { className: 'dim', style: 'text-align:center' },
        today < L.RULES.start ? 'Счёт начнётся 1 января. Сейчас можно потренироваться отмечать дни.'
          : `Дней за ${today.slice(0, 4)} год. За этот месяц: ${me.month}${him ? ` и ${him.month}` : ''}`),
      h('p', { className: 'dim', style: 'text-align:center' }, await syncLine())),
    h('section', { className: 'card' },
      h('h1', {}, done ? 'Неделя закрыта ✓' : `На этой неделе ${me.week} из ${L.RULES.weekMax}`),
      h('div', { className: 'week' }, WD.map((w, i) => {
        const d = L.addDays(mon, i);
        return h('div', { className: `${dates.has(d) ? 'on' : ''} ${d === today ? 'now' : ''}` }, w,
          h('i', {}, dates.has(d) ? '✓' : String(Number(d.slice(8)))));
      })),
      done && h('p', { className: 'dim' }, 'Дальше отдых: в счёт идут три дня. Лишнюю тренировку можно записать для себя.')),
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
    return h('div', {}, h('div', { className: 'month' }, h('h2', {}, name), tally(first.slice(0, 7))), h('div', { className: 'days' },
      Array.from({ length: L.weekday(first) }, () => h('span', { style: 'background:none' })),
      Array.from({ length: len }, (_, i) => {
        const d = L.addDays(first, i);
        if (!active.has(d)) return h('span', {}, String(i + 1));
        return h('button', { className: counted.has(d) ? 'on' : 'extra', 'aria-label': nice(d), onclick: () => open(d) }, String(i + 1));
      })));
  }).filter(Boolean).reverse());
}

async function yearView(arg) {
  const today = L.localToday();
  const friend = await db.meta('friend');
  const who = arg === 'friend' && friend ? 'friend' : 'me';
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
      h('button', { 'aria-pressed': String(who === 'me'), onclick: () => { location.hash = '#year'; } }, 'Я'),
      h('button', { 'aria-pressed': String(who === 'friend'), onclick: () => { location.hash = '#year/friend'; } }, friend.name || 'Друг')),
    h('p', { className: 'dim' }, 'Закрашенные дни дают очко. Обведённые — четвёртая тренировка за неделю и дальше: записаны для себя, очков не дают.'),
    h('section', { className: `card ${who === 'friend' ? 'him' : ''}` }, calendar(entries, year, today, open, tally)),
    early.length > 0 && h('section', { className: 'card' }, h('h2', {}, 'До начала счёта'),
      early.map((d) => h('button', { onclick: () => open(d) }, nice(d)))),
  ];
}

const exLine = (x) => [x.name, x.kg ? `${x.kg} кг` : '', x.sets && x.reps ? `${x.sets} × ${x.reps}` : (x.reps ? `${x.reps} раз` : '')].filter(Boolean).join(', ');

async function friendDay(date) {
  const e = (await db.meta('friend'))?.entries.find((x) => x.date === date && !x.deleted);
  if (!e) return [h('h1', {}, 'Записи нет')];
  const img = await db.photo(date, 'friend');
  return [h('h1', {}, nice(date)), h('section', { className: 'card' },
    img ? h('img', { className: 'photo', src: img, alt: 'Фото друга' }) : h('p', { className: 'dim' }, 'В файле друга нет фото'),
    h('p', {}, e.place === 'gym' ? 'Зал' : 'Дом'), e.note && h('p', {}, e.note), e.exercises.map((x) => h('p', {}, exLine(x))))];
}

async function day(date) {
  const today = L.localToday();
  if (!L.isDate(date)) date = today;
  const all = (await db.entries()).filter((e) => !e.deleted);
  const old = all.find((e) => e.date === date);
  const last = all.filter((e) => e.date < date && e.exercises.length).pop();
  let img = await db.photo(date);
  let fresh = null;
  let place = old?.place ?? all.at(-1)?.place ?? 'home';
  const names = [...new Set(['Отжимания', 'Подтягивания', 'Приседания', 'Жим гантелей', 'Тяга гантели', ...all.flatMap((e) => e.exercises.map((x) => x.name))])];

  const dateInput = h('input', { type: 'date', value: date, max: today, disabled: !!old });
  const note = h('textarea', { rows: 2, maxLength: 500, value: old?.note ?? '' });
  const places = h('div', { className: 'two' });
  const paintPlaces = () => places.replaceChildren(...[['home', 'Дом'], ['gym', 'Зал']].map(([k, t]) =>
    h('button', { 'aria-pressed': String(place === k), onclick: () => { place = k; paintPlaces(); } }, t)));
  paintPlaces();

  const rows = h('div', { style: 'display:grid;gap:12px' });
  const n = (label, key, x, mode) => h('label', { className: 'f' }, label, h('input', { inputMode: mode, 'data-k': key, value: x[key] || '' }));
  const addRow = (x = {}) => {
    const row = h('div', { className: 'ex' },
      h('label', { className: 'f name' }, 'Упражнение', h('input', { 'data-k': 'name', list: 'names', maxLength: 80, value: x.name ?? '' })),
      n('Кг', 'kg', x, 'decimal'), n('Повторы', 'reps', x, 'numeric'), n('Подходы', 'sets', x, 'numeric'),
      h('button', { 'aria-label': 'Убрать упражнение', onclick: () => row.remove() }, '✗'));
    rows.append(row);
  };
  (old?.exercises ?? []).forEach(addRow);
  const readRows = () => [...rows.children].map((r) => {
    const v = (k) => r.querySelector(`[data-k=${k}]`).value.trim();
    const x = { name: v('name') };
    for (const k of ['kg', 'reps', 'sets']) {
      x[k] = Number(v(k).replace(',', '.'));
      if (!Number.isFinite(x[k]) || x[k] < 0) throw new Error('В упражнениях должны быть числа');
    }
    if (!x.name && (x.kg || x.reps || x.sets)) throw new Error('Напиши название упражнения');
    return x;
  }).filter((x) => x.name);

  const save = guard(async () => {
    const d = dateInput.value;
    if (!old) {
      const p = L.dateProblem(d, L.localToday()); if (p) throw new Error(p);
      if (all.some((e) => e.date === d)) throw new Error('За этот день запись уже есть, открой её в календаре');
    }
    if (L.RULES.photoRequired && !img) throw new Error('Добавь фото, без него день не засчитается');
    await db.save({ date: d, place, note: note.value.trim(), exercises: readRows(), photoId: fresh ? Date.now() : (old?.photoId ?? 0), updatedAt: Date.now(), deleted: false }, fresh);
    autoSync(true);
    toast('Записано ✓'); location.hash = '#home';
  });
  const pick = async (f) => { fresh = img = await shrink(f); paint(); };
  // Большое поле: нажал и снимаешь, на готовом фото — переснимаешь.
  const shot = filePicker('', { accept: 'image/*', capture: 'environment', 'aria-label': 'Снять фото тренировки' }, pick);
  const shotInput = shot.querySelector('input');
  const paint = () => {
    shot.className = `file shot ${img ? 'has' : ''}`;
    shot.replaceChildren(...(img ? [h('img', { className: 'photo', src: img, alt: 'Фото тренировки' }), h('small', {}, 'Нажми, чтобы переснять')]
      : [h('span', {}, 'Сфотографировать'), h('small', {}, 'Без фото день не засчитается')]), shotInput);
  };
  paint();

  return [
    h('h1', {}, old ? nice(date) : 'Новая тренировка'),
    h('section', { className: 'card' }, shot, filePicker(img ? 'Заменить из галереи' : 'Выбрать из галереи', { accept: 'image/*' }, pick),
      !old && h('label', { className: 'f' }, 'Дата', dateInput), places),
    h('section', { className: 'card' }, h('details', { open: !!(old?.note || old?.exercises.length) }, h('summary', {}, 'Заметка и упражнения'), h('div', { className: 'in' },
      h('p', { className: 'dim' }, 'По желанию, на счёт не влияют.'), h('label', { className: 'f' }, 'Заметка', note),
      h('datalist', { id: 'names' }, names.map((x) => h('option', { value: x }))), rows,
      h('button', { onclick: () => addRow() }, 'Добавить упражнение'),
      last && h('button', { onclick: () => last.exercises.forEach(addRow) }, 'Как в прошлый раз')))),
    h('button', { className: 'main', onclick: save }, 'Сохранить'),
    old && h('button', { className: 'bad', onclick: guard(async () => {
      if (!(await ask('Удалить эту тренировку вместе с фото?', 'Удалить'))) return;
      await db.remove(date); autoSync(true); toast('Удалено'); location.hash = '#home';
    }) }, 'Удалить тренировку'),
  ];
}

async function exportFile(withPhotos) {
  const data = { app: 'sport-tracker', version: 1, name: (await db.meta('name')) || '', exportedAt: new Date().toISOString(),
    entries: await db.entries(), photos: withPhotos ? await db.allPhotos() : {} };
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
  if (s?.error) return `${s.error}. Записи целы, отправлю позже`;
  return s?.at ? `Обновлено ${when(s.at)}` : 'Ещё не синхронизировано';
}

// Сама, без кнопок: при открытии (не чаще раза в 10 минут) и после каждого изменения.
async function autoSync(force = false) {
  try {
    const s = await db.meta('syncState');
    if (!force && s?.at && !s.error && Date.now() - s.at < 600000) return;
    if (!(await sync())) return;
  } catch (e) { if (!(e instanceof Offline)) { console.error(e); toast(e.message); } }
  // Открытую форму не трогаем, чтобы не стереть введённое.
  if (['', 'home', 'year'].includes(location.hash.slice(1).split('/')[0])) render(true);
}

const field = (label, props) => { const i = h('input', { autocomplete: 'off', autocapitalize: 'off', spellcheck: false, ...props }); return [h('label', { className: 'f' }, label, i), i]; };

async function shareText(text) {
  if (matchMedia('(pointer: coarse)').matches && navigator.share) {
    try { await navigator.share({ text }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  await navigator.clipboard.writeText(text); toast('Код скопирован. Отправь его другу лично');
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
        h('p', { className: 'dim' }, 'Получится одна строка. Друг вставит её у себя, и всё настроится. Отправляй только ему.'), ft,
        h('button', { onclick: guard(async () => {
          const c = { repo: cfg.repo, token: friendToken.value.trim(), role: 'b' };
          if (c.token === cfg.token) throw new Error('Это твой ключ. Другу нужен отдельный');
          await check(c); await shareText(makeCode(c));
        }) }, 'Создать код для друга'))));
  }
  // На iPhone у Safari и у приложения с иконки разная память.
  if (/iPhone|iPad/.test(navigator.userAgent) && !navigator.standalone) {
    return box(h('p', {}, 'Сначала поставь приложение: кнопка «Поделиться» в Safari, затем «На экран “Домой”». Код вставляй уже там, открыв приложение с новой иконки.'));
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
    await syncCard(),
    !synced && h('section', { className: 'card' }, h('h2', {}, 'Друг'),
      h('p', { className: 'dim' }, 'Пока нет синхронизации, обменивайтесь файлами: друг отправляет свой, ты загружаешь его здесь.'),
      filePicker('Загрузить файл друга', json, async (f) => {
        const d = L.parseBackup(await f.text());
        await db.setFriend(d); toast(`Счёт друга обновлён, записей: ${d.entries.filter((e) => !e.deleted).length}`);
      })),
    h('section', { className: 'card' }, h('details', {}, h('summary', {}, synced ? 'Копия и отключение' : 'Копия'), h('div', { className: 'in' },
      h('p', { className: 'dim' }, 'С синхронизацией копия делается сама. Без неё записи лежат только в этом телефоне и пропадут вместе с приложением.'),
      h('button', { onclick: guard(() => exportFile(true)) }, 'Сохранить всё с фото'),
      h('button', { onclick: guard(() => exportFile(false)) }, 'Сохранить без фото'),
      filePicker('Восстановить из копии', json, async (f) => {
        const d = L.parseBackup(await f.text());
        if (!(await ask(`Добавить в мои записи данные из файла${d.name ? ` («${d.name}»)` : ''}?`, 'Добавить'))) return;
        toast(`Восстановлено записей: ${await db.restore(d)}`); autoSync(true);
      }),
      synced && h('button', { className: 'bad', onclick: guard(async () => {
        if (!(await ask('Отключить синхронизацию? Записи в телефоне останутся.', 'Отключить'))) return;
        await db.setMeta('sync', null); await db.setMeta('syncState', null); await render();
      }) }, 'Отключить синхронизацию')))),
  ];
}

const routes = { home, year: yearView, more, day, friend: friendDay };
let run = 0;
async function render(quiet) {
  const [name, arg] = location.hash.slice(1).split('/');
  const key = routes[name] ? name : 'home';
  const id = ++run;
  try {
    const nodes = await routes[key](arg);
    if (id !== run) return;
    screen.replaceChildren(...nodes.filter(Boolean));
  } catch (e) { console.error(e); screen.replaceChildren(h('p', {}, 'Не удалось открыть данные. Перезапусти приложение.')); }
  if (quiet !== true) scrollTo(0, 0);
  const tab = { day: 'home', friend: 'year' }[key] ?? key;
  document.querySelectorAll('nav a').forEach((a) => a.classList.toggle('on', a.hash === `#${tab}`));
}
// Айфон может пропустить запрет зума в разметке.
addEventListener('gesturestart', (e) => e.preventDefault());
// Меню браузера при долгом нажатии оставляем только в полях ввода.
addEventListener('contextmenu', (e) => { if (!e.target.closest('input, textarea')) e.preventDefault(); });
addEventListener('hashchange', render);
// Телефон мог проспать полночь: обновляем главный экран при возвращении.
document.addEventListener('visibilitychange', () => { if (document.hidden) return; if (['', '#home'].includes(location.hash)) render(); autoSync(); });
addEventListener('online', () => autoSync(true));
render().then(() => autoSync());
navigator.storage?.persist?.();
navigator.serviceWorker?.register('sw.js').catch(console.error);
