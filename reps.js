// Счёт отжиманий по точкам тела (MediaPipe Pose, 33 точки, координаты от 0 до 1).
const SIDES = [{ sh: 11, el: 13, wr: 15, hip: 23 }, { sh: 12, el: 14, wr: 16, hip: 24 }];
// up и down: угол в локте; depth: насколько плечо ниже локтя, в долях длины плеча (0 = вровень).
// Подобрано по видео Арсения: полные 0…0,3, неполные -0,2 и -0,35.
export const PUSH = { up: 140, down: 90, depth: -0.1, seen: 0.5, minMs: 500, lostMs: 1000, smoothMs: 250 };

const seen = (p) => p?.visibility ?? 0;
function elbow(a, b, c) {
  const v = Math.atan2(a.y - b.y, a.x - b.x) - Math.atan2(c.y - b.y, c.x - b.x);
  const d = Math.abs(v * 180 / Math.PI) % 360;
  return d > 180 ? 360 - d : d;
}

const middle = (list) => (list.length < 3 ? list.at(-1) : [...list].sort((a, b) => a - b)[list.length >> 1]);

// Повтор: руки прямые → плечо опустилось до локтя → снова прямые, и всё это время тело лежит, а кисти ниже плеч.
export function pushUps(rules = PUSH) {
  let count = 0; let phase = null; let angle = null; let okAt = 0; let upAt = 0; let raw = [];
  const lose = (t, state) => { if (t - okAt > rules.lostMs) { phase = null; angle = null; raw = []; } return { count, state, angle }; };
  return (points, width, height, t) => {
    if (!points) return lose(t, 'lost');
    const best = SIDES.map((s) => ({ s, v: Math.min(seen(points[s.sh]), seen(points[s.el]), seen(points[s.wr])) })).sort((a, b) => b.v - a.v)[0];
    const [sh, el, wr, hip] = ['sh', 'el', 'wr', 'hip'].map((k) => points[best.s[k]]).map((p) => ({ x: p.x * width, y: p.y * height, visibility: p.visibility }));
    if (best.v < rules.seen || seen(hip) < rules.seen) return lose(t, 'lost');
    if (Math.abs(sh.y - hip.y) > Math.abs(sh.x - hip.x) || wr.y <= sh.y) return lose(t, 'pose');
    okAt = t;
    // Медиана трёх кадров убирает одиночные скачки точек. На медленном телефоне кадры редкие, там сглаживание съело бы повтор.
    raw = [...raw, { t, angle: elbow(sh, el, wr), depth: (sh.y - el.y) / (Math.hypot(sh.x - el.x, sh.y - el.y) || 1) }].filter((r) => t - r.t <= rules.smoothMs).slice(-3);
    angle = middle(raw.map((r) => r.angle));
    const depth = middle(raw.map((r) => r.depth));
    if (angle >= rules.up) {
      if (phase === 'down' && t - upAt >= rules.minMs) count++;
      if (phase !== 'down' || t - upAt >= rules.minMs) { phase = 'up'; upAt = t; }
    } else if (angle <= rules.down && depth >= rules.depth && phase === 'up') phase = 'down';
    return { count, state: 'ok', angle };
  };
}
