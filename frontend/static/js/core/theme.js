/**
 * MÓDULO CORE: GESTIÓN DE TEMA (LIGHT / DARK MODE)
 */

export function initTheme() {
  const themeToggle = document.getElementById('theme-toggle');
  if (themeToggle) {
    themeToggle.addEventListener('click', toggleDarkMode);
  }
}

export function toggleDarkMode() {
  const curr = document.documentElement.getAttribute('data-theme') || 'light';
  const next = (curr === 'dark') ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  try {
    localStorage.setItem('alertamesh_theme', next);
  } catch (e) {}

  window.dispatchEvent(new CustomEvent('alertamesh:themechange', { detail: { theme: next } }));
  return next;
}
