// The theme: the reader's choice (saved), else the system's. Loaded in
// <head>, before the page paints, so it never flashes the other theme.
(() => {
  const root = document.documentElement;
  const media = window.matchMedia('(prefers-color-scheme: light)');
  let saved = null;
  try {
    saved = localStorage.getItem('theme');
  } catch {}
  const system = () => (media.matches ? 'light' : 'dark');
  const apply = (theme) => {
    root.dataset.theme = theme;
    for (const meta of document.querySelectorAll('meta[name="theme-color"]')) {
      meta.content = theme === 'light' ? '#f6f7fb' : '#070910';
    }
    const button = document.querySelector('.theme-toggle');
    if (button) {
      const next = theme === 'light' ? 'dark' : 'light';
      button.setAttribute('aria-label', `Switch to the ${next} theme`);
      button.title = `Switch to the ${next} theme`;
    }
  };
  apply(saved === 'light' || saved === 'dark' ? saved : system());
  media.addEventListener('change', () => {
    if (!saved) apply(system());
  });
  document.addEventListener('DOMContentLoaded', () => {
    const button = document.querySelector('.theme-toggle');
    if (!button) return;
    button.hidden = false;
    apply(root.dataset.theme);
    button.addEventListener('click', () => {
      saved = root.dataset.theme === 'light' ? 'dark' : 'light';
      try {
        localStorage.setItem('theme', saved);
      } catch {}
      apply(saved);
    });
  });
})();
