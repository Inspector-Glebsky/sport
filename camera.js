// Счёт повторов камерой. Кадры разбираются прямо в телефоне: видео не сохраняется и никуда не уходит.
import { counter } from './reps.js';

const BONES = [[11, 13], [13, 15], [12, 14], [14, 16], [11, 12], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28]];
const url = (f) => new URL(`pose/${f}`, import.meta.url).href;
let ready = null; // распознавание грузится один раз
let stamp = 0; // время кадра должно расти, иначе распознавание останавливается
function load() {
  ready ??= (async () => {
    const { PoseLandmarker } = await import('./pose/vision_bundle.mjs');
    const files = { wasmLoaderPath: url('vision_wasm_internal.js'), wasmBinaryPath: url('vision_wasm_internal.wasm') };
    const make = (delegate) => PoseLandmarker.createFromOptions(files, { baseOptions: { modelAssetPath: url('pose_landmarker_lite.task'), delegate }, runningMode: 'VIDEO', numPoses: 1 });
    return make('GPU').catch(() => make('CPU'));
  })().catch((e) => { ready = null; console.error(e); throw new Error('Распознавание не загрузилось. Нужен интернет'); });
  return ready;
}

async function camera() {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('Камера здесь недоступна');
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } } });
  } catch (e) { throw new Error(e.name === 'NotAllowedError' ? 'Нет доступа к камере' : 'Камера не открылась'); }
}

const HINTS = {
  push: 'Поставь телефон сбоку, чтобы было видно всё тело',
  dips: 'Поставь телефон сбоку, чтобы было видно руки и корпус',
  pull: 'Поставь телефон сзади, чтобы было видно руки и корпус',
};
const STATUS = { lost: 'Не вижу тебя целиком', side: 'Повернись спиной к телефону' };
// Подсказку убирают отдельно для каждого упражнения: ставить телефон надо по-разному.
const hintKey = (kind) => (kind === 'push' ? 'camHint' : `camHint-${kind}`);
const hintOff = (kind) => { try { return localStorage.getItem(hintKey(kind)) === 'off'; } catch { return false; } };

// Возвращает число повторов или null, если отменили. Экран поверх остальных, адрес не меняется: иначе iPhone снова спросит доступ.
export async function countReps(h, kind) {
  const stream = await camera();
  let lock = null; let live = true; let count = 0;
  try {
    const video = h('video', { muted: true, playsInline: true, srcObject: stream });
    const canvas = h('canvas', {});
    const total = h('b', { className: 'cam-count' }, '0');
    const status = h('p', { className: 'cam-status', role: 'status' }, 'Загружаю…');
    const show = (on) => { hint.hidden = !on; help.hidden = on; try { localStorage.setItem(hintKey(kind), on ? 'on' : 'off'); } catch { /* запомним до закрытия */ } };
    const hint = h('div', { className: 'cam-hint' }, h('p', {}, HINTS[kind]), h('button', { 'aria-label': 'Убрать подсказку', onclick: () => show(false) }, '✗'));
    const help = h('button', { className: 'cam-help', 'aria-label': 'Показать подсказку', onclick: () => show(true) }, '?');
    const dialog = h('dialog', { className: 'cam' }, video, canvas, h('div', { className: 'cam-top' }, total, status), help,
      h('div', { className: 'cam-bottom' }, hint, h('div', { className: 'two' },
        h('button', { onclick: () => dialog.close() }, 'Отмена'), h('button', { className: 'main', onclick: () => dialog.close('ok') }, 'Готово'))));
    const closed = new Promise((ok) => { dialog.addEventListener('close', ok, { once: true }); });
    show(!hintOff(kind));
    document.body.append(dialog); dialog.showModal();
    try {
      await video.play();
      lock = await navigator.wakeLock?.request('screen').catch(() => null);
      const pose = await Promise.race([load(), closed.then(() => null)]);
      if (pose && dialog.open) {
        const next = counter(kind);
        const g = canvas.getContext('2d');
        let last = -1;
        const tick = () => {
          if (!live) return;
          requestAnimationFrame(tick);
          if (video.readyState < 2 || video.currentTime === last) return;
          last = video.currentTime;
          const w = canvas.width = video.videoWidth; const hh = canvas.height = video.videoHeight;
          const now = stamp = Math.max(stamp + 1, performance.now());
          let points;
          try { points = pose.detectForVideo(video, now).landmarks[0]; } catch (e) {
            console.error(e); live = false; ready = null;
            status.textContent = 'Счёт остановился. Открой камеру заново';
            return;
          }
          const r = next(points, w, hh, now);
          if (r.count !== count) { count = r.count; total.textContent = String(count); }
          status.textContent = STATUS[r.state] ?? '';
          if (!points) return;
          g.lineWidth = w / 160; g.lineCap = 'round'; g.strokeStyle = r.state === 'ok' ? '#6cc486' : '#ffffff90';
          for (const [a, b] of BONES) {
            if (Math.min(points[a].visibility, points[b].visibility) < 0.5) continue;
            g.beginPath(); g.moveTo(points[a].x * w, points[a].y * hh); g.lineTo(points[b].x * w, points[b].y * hh); g.stroke();
          }
        };
        tick();
      }
      await closed;
      return dialog.returnValue === 'ok' ? count : null;
    } finally { dialog.remove(); }
  } finally {
    live = false; stream.getTracks().forEach((t) => t.stop()); lock?.release().catch(() => {});
  }
}
