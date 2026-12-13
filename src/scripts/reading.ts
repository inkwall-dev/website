// Reading helpers for the docs and the blog posts. Each one only adds to a
// page that already works without JavaScript: the copy buttons and the
// progress bar stay hidden, and the table of contents is a plain list.

// Copy buttons on code blocks. A terminal block copies its commands (the
// lines after "$ "), not their output.
function copyButtons() {
  if (!navigator.clipboard) return;
  const status = document.createElement('p');
  status.className = 'visually-hidden';
  status.setAttribute('role', 'status');
  document.body.append(status);
  for (const button of document.querySelectorAll<HTMLButtonElement>('button[data-copy-code]')) {
    const block = button.closest('.code-head');
    const pre = block?.nextElementSibling;
    if (!block || !(pre instanceof HTMLPreElement)) continue;
    button.hidden = false;
    button.setAttribute('aria-label', `Copy the ${block.querySelector('.code-lang')?.textContent ?? 'code'} block`);
    const label = button.querySelector('.copy-label');
    button.addEventListener('click', async () => {
      const lines = (pre.textContent ?? '').replace(/\n$/, '').split('\n');
      const commands = lines.filter((l) => l.startsWith('$ ')).map((l) => l.slice(2));
      const copied = block.getAttribute('data-lang') === 'console' && commands.length ? commands.join('\n') : lines.join('\n');
      try {
        await navigator.clipboard.writeText(copied);
        button.classList.add('done');
        if (label) label.textContent = 'Copied';
        status.textContent = commands.length && block.getAttribute('data-lang') === 'console' ? 'Commands copied' : 'Code copied';
      } catch {
        status.textContent = 'Copying failed: select the code instead';
      }
      setTimeout(() => {
        button.classList.remove('done');
        if (label) label.textContent = 'Copy';
        status.textContent = '';
      }, 2000);
    });
  }
}

// The reading-progress bar and the table of contents' current section,
// both from the scroll position.
function scrollState() {
  const bar = document.querySelector<HTMLElement>('.read-progress');
  const article = document.querySelector<HTMLElement>('[data-reading]');
  const links = [...document.querySelectorAll<HTMLAnchorElement>('.toc-nav a[href^="#"]')];
  const headings = [...new Set(links.map((a) => decodeURIComponent(a.hash.slice(1))))]
    .map((id) => document.getElementById(id))
    .filter((h): h is HTMLElement => h !== null);
  if (bar && article) bar.hidden = false;

  let queued = false;
  const update = () => {
    queued = false;
    if (bar && article) {
      const top = article.getBoundingClientRect().top + window.scrollY;
      const span = article.offsetHeight - window.innerHeight;
      const done = span > 0 ? (window.scrollY - top) / span : 1;
      bar.style.setProperty('--progress', String(Math.min(1, Math.max(0, done))));
    }
    if (headings.length) {
      // The last heading above a line a little under the sticky header,
      // or the last one when the page is scrolled to the bottom.
      const line = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) + 24 || 100;
      const bottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
      let current: HTMLElement | undefined = bottom ? headings[headings.length - 1] : undefined;
      if (!current) for (const h of headings) if (h.getBoundingClientRect().top <= line) current = h;
      for (const a of links) {
        if (current && decodeURIComponent(a.hash.slice(1)) === current.id) a.setAttribute('aria-current', 'true');
        else a.removeAttribute('aria-current');
      }
    }
  };
  const queue = () => {
    if (!queued) {
      queued = true;
      requestAnimationFrame(update);
    }
  };
  addEventListener('scroll', queue, { passive: true });
  addEventListener('resize', queue);
  update();
}

// A long sidebar scrolls itself, not the page, to show the current page.
function sidebarToCurrent() {
  const sidebar = document.querySelector<HTMLElement>('.sidebar');
  const current = sidebar?.querySelector<HTMLElement>('[aria-current="page"]');
  if (!sidebar || !current || sidebar.scrollHeight <= sidebar.clientHeight) return;
  const offset = current.getBoundingClientRect().top - sidebar.getBoundingClientRect().top + sidebar.scrollTop;
  if (offset > sidebar.clientHeight * 0.6) sidebar.scrollTop = offset - sidebar.clientHeight / 3;
}

copyButtons();
scrollState();
sidebarToCurrent();
