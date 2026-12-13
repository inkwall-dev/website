// Build-time touches to the Markdown of the docs and the blog, so the
// pages read well without JavaScript: heading anchors, callouts, labelled
// table cells that stack on narrow screens, and code blocks with a header
// and a hanging indent when a line wraps. A Sätteri hast plugin, Astro's
// Markdown processor.
import GithubSlugger from 'github-slugger';

// Headings that get an anchor link; the table of contents lists h2 and h3.
const anchored = new Set(['h2', 'h3', 'h4']);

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

const text = (value) => ({ type: 'text', value });
const el = (tagName, properties, children = []) => ({ type: 'element', tagName, properties, children });
const kids = (node, tagName) => (node.children ?? []).filter((c) => c.type === 'element' && c.tagName === tagName);

const icon = (d, size = 16) =>
  el('svg', { viewBox: '0 0 24 24', width: size, height: size, ariaHidden: 'true', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' }, [
    el('path', { d }),
  ]);

const linkIcon = 'M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1 M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1';
const copyIcon = 'M9 9h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V10a1 1 0 0 1 1-1Z M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1';
const infoIcon = 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z M12 11v5 M12 7.5v.01';

// One instance per document: the slugger counts repeated headings.
export function reading() {
  // Each heading's id is the one Astro's own pass would give (it runs after
  // this plugin and keeps ids already set), so links to #anchors keep
  // working.
  const slugger = new GithubSlugger();
  return {
    name: 'reading',
    element: [
      {
        filter: ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'],
        visit(node, ctx) {
          let id = node.properties?.id;
          if (typeof id !== 'string') {
            id = slugger.slug(ctx.textContent(node));
            ctx.setProperty(node, 'id', id);
          }
          if (!anchored.has(node.tagName)) return;
          ctx.wrapNode(
            node,
            el('div', { className: ['heading', `heading-${node.tagName}`] }, [
              el('a', { className: ['anchor'], href: `#${id}` }, [
                icon(linkIcon),
                el('span', { className: ['visually-hidden'] }, [text(`Section titled “${ctx.textContent(node).trim()}”`)]),
              ]),
            ]),
          );
        },
      },
      {
        filter: ['table'],
        visit(node, ctx) {
          const head = kids(node, 'thead')[0];
          const labels = head ? kids(kids(head, 'tr')[0] ?? {}, 'th').map((th) => ctx.textContent(th).trim()) : [];
          for (const body of kids(node, 'tbody')) {
            for (const row of kids(body, 'tr')) {
              kids(row, 'td').forEach((td, i) => {
                if (labels[i]) ctx.setProperty(td, 'dataLabel', labels[i]);
              });
            }
          }
          ctx.wrapNode(node, el('div', { className: ['table-wrap'] }, []));
        },
      },
      {
        // A header above each code block, with its language and a copy
        // button that stays hidden until the page's script finds a clipboard.
        filter: ['pre'],
        visit(node, ctx) {
          const lang = node.properties?.dataLanguage;
          const label = languages[lang] ?? (lang && lang !== 'plaintext' ? String(lang).toUpperCase() : 'Code');
          ctx.insertBefore(
            node,
            el('div', { className: ['code-head'], dataLang: lang ?? 'text' }, [
              el('span', { className: ['code-lang'] }, [text(label)]),
              el('button', { type: 'button', className: ['copy'], hidden: true, dataCopyCode: '' }, [
                icon(copyIcon, 15),
                el('span', { className: ['copy-label'] }, [text('Copy')]),
              ]),
            ]),
          );
        },
      },
      {
        // A quote in the docs is a note to the reader: an icon and a tinted box.
        filter: ['blockquote'],
        visit(node, ctx) {
          ctx.setProperty(node, 'className', ['callout']);
          ctx.prependChild(node, el('span', { className: ['callout-icon'] }, [icon(infoIcon, 18)]));
        },
      },
    ],
  };
}

// Each line of a code block knows its indent, so a line that wraps
// continues under its own text, two columns further in (global.css).
const lineText = (node) => (node.type === 'text' ? node.value : (node.children ?? []).map(lineText).join(''));
export const hangingIndent = {
  name: 'hanging-indent',
  line(node) {
    const indent = /^[ \t]*/.exec(lineText(node))[0].replace(/\t/g, '  ').length;
    if (indent > 0) node.properties.style = `--indent:${indent}ch`;
  },
};
