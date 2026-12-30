// Счёт повторов по точкам тела (MediaPipe Pose, 33 точки, координаты от 0 до 1).
// Все пороги подобраны по видео Арсения, точки с них лежат в tests/*-video.json.
const SIDES = [{ sh: 11, el: 13, wr: 15, hip: 23 }, { sh: 12, el: 14, wr: 16, hip: 24 }];
// tried и again: движение было, но повтор неполный (сгиб меньше нужного или руки между повторами не выпрямлены).
const BASE = { tried: 120, again: 115, readyMs: 400, seen: 0.5, lostMs: 1000, smoothMs: 250, minMs: 500 };
// up и down: угол в локте; depth: насколько плечо ниже локтя, в долях длины плеча (0 = вровень).
// Отжимания: полные 0…0,3, неполные -0,2 и -0,35. Брусья: полные 0,15…0,45, неполные -0,1 и 0,02.
export const PUSH = { ...BASE, up: 140, down: 80, depth: -0.07, pose: (sh, wr, hip) => Math.abs(sh.y - hip.y) <= Math.abs(sh.x - hip.x) && wr.y > sh.y };
export const DIPS = { ...BASE, up: 140, down: 88, depth: 0.12, pose: (sh, wr) => wr.y > sh.y };
// top: насколько локти ниже плеч в верхней точке, в длинах плеча. Полные 0,97…1,2, неполное 0,4.
// holdMs: сколько верх надо удержать. В полных это 0,6 с и дольше, «халтурное» пролетает верх за 0,2 с.
export const PULL = { ...BASE, up: 140, top: 0.75, holdMs: 300, rise: 1, tried: 0.7, wide: 0.2, minMs: 300, smoothMs: 450 };

const seen = (p) => p?.visibility ?? 0;
const mid = (a, b) => (a + b) / 2;
function elbow(a, b, c) {
  const v = Math.atan2(a.y - b.y, a.x - b.x) - Math.atan2(c.y - b.y, c.x - b.x);
  const d = Math.abs(v * 180 / Math.PI) % 360;
  return d > 180 ? 360 - d : d;
}
const middle = (list) => (list.length < 3 ? list.at(-1) : [...list].sort((a, b) => a - b)[list.length >> 1]);
// Медиана трёх кадров убирает одиночные скачки точек. На медленном телефоне кадры редкие, там сглаживание съело бы повтор.
function smoother(ms) {
  let raw = [];
  const add = (t, v) => { raw = [...raw, { t, v }].filter((r) => t - r.t <= ms).slice(-3); return v.map((_, i) => middle(raw.map((r) => r.v[i]))); };
  return { add, clear: () => { raw = []; } };
}
const scaled = (points, width, height) => (i) => ({ x: points[i].x * width, y: points[i].y * height, visibility: points[i].visibility });

// Отжимания и брусья, вид сбоку: руки прямые → плечо опустилось до локтя → снова прямые.
function bends(rules) {
  let count = 0; let miss = 0; let phase = null; let okAt = 0; let upAt = 0; let low = 180; let high = 0; let still = 0; let ready = false; const smooth = smoother(rules.smoothMs);
  const lose = (t, state) => { if (t - okAt > rules.lostMs) { phase = null; ready = false; smooth.clear(); } return { count, miss, state }; };
  return (points, width, height, t) => {
    if (!points) return lose(t, 'lost');
    const best = SIDES.map((s) => ({ s, v: Math.min(seen(points[s.sh]), seen(points[s.el]), seen(points[s.wr])) })).sort((a, b) => b.v - a.v)[0];
    const at = scaled(points, width, height);
    const [sh, el, wr, hip] = ['sh', 'el', 'wr', 'hip'].map((k) => at(best.s[k]));
    if (best.v < rules.seen || seen(hip) < rules.seen) return lose(t, 'lost');
    if (!rules.pose(sh, wr, hip)) return lose(t, 'pose');
    okAt = t;
    const [angle, depth] = smooth.add(t, [elbow(sh, el, wr), (sh.y - el.y) / (Math.hypot(sh.x - el.x, sh.y - el.y) || 1)]);
    if (angle >= rules.up) {
      if (phase === 'down' && t - upAt >= rules.minMs) count++;
      // Пока человек только занимает место, руки тоже гнутся: ждём, чтобы он хоть раз постоял на прямых.
      if (phase === 'up' && low <= rules.tried && ready) miss++;
      if (phase !== 'up' || low <= rules.tried) still = t;
      if (t - still >= rules.readyMs || count) ready = true;
      if (phase !== 'down' || t - upAt >= rules.minMs) { phase = 'up'; upAt = t; low = 180; }
    } else if (angle <= rules.down && depth >= rules.depth && phase) {
      if (phase === 'down' && high >= rules.again) miss++;
      phase = 'down'; high = 0;
    } else { low = Math.min(low, angle); high = Math.max(high, angle); }
    return { count, miss, state: 'ok' };
  };
}

// Подтягивания, вид сзади: вис на прямых руках → подъём, пока локти не окажутся заметно ниже плеч.
// Сравниваем плечи с локтями, а не с перекладиной: кисти наверху плохо видны, а высота подъёма в кадре зависит от места телефона.
function pulls(rules) {
  let count = 0; let miss = 0; let phase = null; let okAt = 0; let hangAt = 0; let peak = 0; let sank = false; let highAt = 0; let hangs = []; const smooth = smoother(rules.smoothMs);
  const lose = (t, state) => { if (t - okAt > rules.lostMs) { phase = null; hangs = []; smooth.clear(); } return { count, miss, state }; };
  return (points, width, height, t) => {
    if (!points) return lose(t, 'lost');
    const at = scaled(points, width, height);
    const [L, R] = SIDES.map((s) => ({ sh: at(s.sh), el: at(s.el), wr: at(s.wr), hip: at(s.hip) }));
    const body = mid(L.hip.y, R.hip.y) - mid(L.sh.y, R.sh.y);
    const arms = [L, R].map((s) => Math.min(seen(s.sh), seen(s.el)));
    // Сбоку дальняя рука закрыта, а плечи в кадре почти сливаются.
    if (Math.min(...arms) < rules.seen) return lose(t, Math.max(...arms) >= rules.seen && Math.abs(L.sh.x - R.sh.x) < body * rules.wide ? 'side' : 'lost');
    okAt = t;
    const [sh, el, wr, left, right, wide] = smooth.add(t, [mid(L.sh.y, R.sh.y), mid(L.el.y, R.el.y), mid(L.wr.y, R.wr.y),
      elbow(L.sh, L.el, L.wr), elbow(R.sh, R.el, R.wr), Math.abs(L.sh.x - R.sh.x) / Math.max(body, 1)]);
    const base = hangs.length ? { sh: middle(hangs.map((x) => x.sh)), arm: middle(hangs.map((x) => x.arm)) } : null;
    if (left >= rules.up && right >= rules.up && wr < el && el < sh && (!base || sh - el >= base.arm * 0.8)) {
      if (wide < rules.wide) return { count, miss, state: 'side' };
      hangs = [...hangs, { sh, arm: sh - el }].slice(-15);
      if (phase === 'hang' && peak >= rules.tried) miss++;
      phase = 'hang'; hangAt = t; peak = 0; sank = false; highAt = t;
    } else if (phase && base) {
      const high = el - sh >= base.arm * rules.top && base.sh - sh >= base.arm * rules.rise;
      if (!high) highAt = t;
      peak = Math.max(peak, (base.sh - sh) / base.arm);
      if (sh > base.sh + base.arm * 0.6) { phase = null; hangs = []; } // спрыгнул
      else if (phase === 'hang' && high && t - highAt >= rules.holdMs && t - hangAt >= rules.minMs) { count++; phase = 'top'; } else if (phase === 'top') {
        if (high && sank) { miss++; sank = false; } else if (el < sh) sank = true;
      }
    }
    return { count, miss, state: 'ok' };
  };
}

export const counter = (kind) => (kind === 'pull' ? pulls(PULL) : bends(kind === 'dips' ? DIPS : PUSH));
