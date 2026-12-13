// Build-time touches to the Markdown of the docs and the blog, so the
// pages read well without JavaScript: heading anchors, callouts, labelled
// table cells that stack on narrow screens, and code blocks with a header
// and a hanging indent when a line wraps.
import GithubSlugger from 'github-slugger';

// Headings that get an anchor link; the table of contents lists h2 and h3.
const headingTags = new Set(['h2', 'h3', 'h4']);

const languages = {
  console: 'Terminal',
  sh: 'Shell',
  yaml: 'YAML',
  json: 'JSON',
  promql: 'PromQL',
  haproxy: 'HAProxy',
  ini: 'INI',
  text: 'Text',
};

const text = (node) =>
  node.type === 'text' ? node.value : (node.children ?? []).map(text).join('');

// The text Astro's own heading pass slugs, so links to #anchors keep
// working: that pass runs after this plugin and keeps ids already set.
const headingText = (node) =>
  node.type === 'text' || node.type === 'raw'
    ? node.value.replace(/\{/g, '${')
    : node.type === 'element' && (node.tagName === 'code' || node.tagName === 'pre')
      ? text(node)
      : (node.children ?? []).map(headingText).join('');

const el = (tagName, properties, children = []) => ({ type: 'element', tagName, properties, children });

const icon = (d, size = 16) =>
  el('svg', { viewBox: '0 0 24 24', width: size, height: size, ariaHidden: 'true', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' }, [
    el('path', { d }),
  ]);

const linkIcon = 'M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1 M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1';
const copyIcon = 'M9 9h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V10a1 1 0 0 1 1-1Z M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1';
const infoIcon = 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z M12 11v5 M12 7.5v.01';

function slugHeading(node, slugger) {
  node.properties ??= {};
  if (typeof node.properties.id !== 'string') {
    let slug = slugger.slug(headingText(node));
    if (slug.endsWith('-')) slug = slug.slice(0, -1);
    node.properties.id = slug;
  }
  return node.properties.id;
}

function heading(node, slugger) {
  const id = slugHeading(node, slugger);
  return el('div', { className: ['heading', `heading-${node.tagName}`] }, [
    node,
    el('a', { className: ['anchor'], href: `#${id}` }, [
      icon(linkIcon),
      el('span', { className: ['visually-hidden'] }, [{ type: 'text', value: `Section titled “${text(node).trim()}”` }]),
    ]),
  ]);
}

function table(node) {
  const head = node.children.find((c) => c.tagName === 'thead');
  const labels = head
    ? (head.children.find((c) => c.tagName === 'tr')?.children ?? []).filter((c) => c.tagName === 'th').map((th) => text(th).trim())
    : [];
  for (const body of node.children.filter((c) => c.tagName === 'tbody')) {
    for (const row of body.children.filter((c) => c.tagName === 'tr')) {
      row.children
        .filter((c) => c.tagName === 'td')
        .forEach((td, i) => {
          if (labels[i]) td.properties = { ...td.properties, dataLabel: labels[i] };
        });
    }
  }
  return el('div', { className: ['table-wrap'] }, [node]);
}

// The copy button stays hidden until the page's script finds a clipboard.
function code(node) {
  const lang = node.properties?.dataLanguage;
  const label = languages[lang] ?? (lang && lang !== 'plaintext' ? String(lang).toUpperCase() : 'Code');
  return el('div', { className: ['code-block'], dataLang: lang ?? 'text' }, [
    el('div', { className: ['code-head'] }, [
      el('span', { className: ['code-lang'] }, [{ type: 'text', value: label }]),
      el('button', { type: 'button', className: ['copy'], hidden: true, dataCopyCode: '' }, [
        icon(copyIcon, 15),
        el('span', { className: ['copy-label'] }, [{ type: 'text', value: 'Copy' }]),
      ]),
    ]),
    node,
  ]);
}

// A quote in the docs is a note to the reader: an icon and a tinted box.
function callout(node) {
  node.properties = { ...node.properties, className: ['callout'] };
  node.children = [
    el('span', { className: ['callout-icon'] }, [icon(infoIcon, 18)]),
    el('div', { className: ['callout-body'] }, node.children),
  ];
  return node;
}

export function rehypeReading() {
  return (tree) => {
    const slugger = new GithubSlugger();
    const walk = (parent) => {
      if (!parent.children) return;
      parent.children = parent.children.map((node) => {
        if (node.type !== 'element') return node;
        if (/^h[1-6]$/.test(node.tagName)) {
          // Every heading takes a slug, in order, as Astro's pass does.
          if (!headingTags.has(node.tagName)) {
            slugHeading(node, slugger);
            return node;
          }
          return heading(node, slugger);
        }
        if (node.tagName === 'table') return table(node);
        if (node.tagName === 'pre') return code(node);
        walk(node);
        return node.tagName === 'blockquote' ? callout(node) : node;
      });
    };
    walk(tree);
  };
}

// Each line of a code block knows its indent, so a line that wraps
// continues under its own text, two columns further in (global.css).
export const hangingIndent = {
  name: 'hanging-indent',
  line(node) {
    const indent = /^[ \t]*/.exec(text(node))[0].replace(/\t/g, '  ').length;
    if (indent > 0) node.properties.style = `--indent:${indent}ch`;
  },
};
