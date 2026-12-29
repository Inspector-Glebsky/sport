// Тема своя на каждом телефоне. Файл грузится до отрисовки, чтобы экран не мигал.
globalThis.THEMES = { clay: 'Глина', forest: 'Лес', sea: 'Море', graphite: 'Графит' };
globalThis.setTheme = (name) => {
  const t = Object.hasOwn(THEMES, name) ? name : 'clay';
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem('theme', t); } catch { /* без памяти тема держится до закрытия */ }
  const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
  document.querySelectorAll('meta[name=theme-color]').forEach((m) => { m.content = bg; });
};
{
  let saved = null;
  try { saved = localStorage.getItem('theme'); } catch { /* останется тема по умолчанию */ }
  setTheme(saved);
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => setTheme(document.documentElement.dataset.theme));
}
