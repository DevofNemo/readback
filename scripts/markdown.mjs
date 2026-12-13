// A small markdown renderer, written out rather than depended on.
//
// The published pages link to the guide and the candidate queue. GitHub Pages
// is served with .nojekyll, which means nothing converts markdown, so a link to
// a .md file hands the visitor raw text. Rendering them here keeps the public
// pages working without adding a build dependency to a project whose whole
// point is not trusting convenience layers it has not read.
//
// It handles what these documents actually use and nothing more: headings,
// paragraphs, bold, italic, inline code, fenced code, links, tables, lists and
// rules. Anything else is left alone rather than half-supported.

const ESCAPE = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ESCAPE[c]);

/** Inline spans. Code first, so that markup inside backticks stays literal. */
function inline(text) {
  const code = [];
  let out = text.replace(/`([^`]+)`/g, (_, body) => {
    code.push(`<code>${esc(body)}</code>`);
    return `\u0000${code.length - 1}\u0000`;
  });

  out = esc(out);
  // Both label and href come out of text that has already been escaped above,
  // so neither is escaped again here. Escaping twice turned a query string's
  // & into &amp;amp; and broke the link, and turned an angle bracket shown as
  // text into a visible &lt; on the page.
  out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, href) => {
    // A link to a sibling markdown document points at its rendered page.
    const target = href.replace(/^(\.\/)?([^/:]+)\.md$/, '$2.html');
    // Only http, https, mailto and relative paths become links. A javascript:
    // or data: URL in a document this renders would otherwise become one. The
    // scheme test runs on the escaped text, where a colon is still a colon, so
    // nothing hides behind an entity; and the href pattern admits no
    // whitespace, so nothing hides behind a leading space either.
    if (/^[a-z][a-z0-9+.-]*:/i.test(target) && !/^(https?|mailto):/i.test(target)) {
      return `${label} (${target})`;
    }
    return `<a href="${target}">${label}</a>`;
  });
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');

  return out.replace(/\u0000(\d+)\u0000/g, (_, i) => code[Number(i)]);
}

function tableRow(line) {
  return line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
}

export function renderMarkdown(source) {
  const lines = source.split('\n');
  const out = [];
  let paragraph = [];
  let list = null;

  const flushParagraph = () => {
    if (paragraph.length) {
      out.push(`<p>${inline(paragraph.join(' '))}</p>`);
      paragraph = [];
    }
  };
  const flushList = () => {
    if (list) {
      out.push(`<${list.tag}>${list.items.map((i) => `<li>${inline(i)}</li>`).join('')}</${list.tag}>`);
      list = null;
    }
  };
  const flush = () => { flushParagraph(); flushList(); };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];

    if (line.startsWith('```')) {
      flush();
      const body = [];
      i += 1;
      while (i < lines.length && !lines[i].startsWith('```')) { body.push(lines[i]); i += 1; }
      out.push(`<pre><code>${esc(body.join('\n'))}</code></pre>`);
      continue;
    }

    if (/^\s*$/.test(line)) { flush(); continue; }

    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      flush();
      const level = heading[1].length;
      out.push(`<h${level}>${inline(heading[2])}</h${level}>`);
      continue;
    }

    if (/^(-{3,}|\*{3,})\s*$/.test(line)) { flush(); out.push('<hr>'); continue; }

    // A table is a header row, a separator, then body rows.
    if (line.trim().startsWith('|') && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1] ?? '')) {
      flush();
      const head = tableRow(line);
      i += 2;
      const body = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) { body.push(tableRow(lines[i])); i += 1; }
      i -= 1;
      out.push(`<table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead>`
        + `<tbody>${body.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
      continue;
    }

    const bullet = line.match(/^\s*[-*]\s+(.*)$/);
    if (bullet) {
      flushParagraph();
      if (!list || list.tag !== 'ul') { flushList(); list = { tag: 'ul', items: [] }; }
      list.items.push(bullet[1]);
      continue;
    }
    const numbered = line.match(/^\s*\d+\.\s+(.*)$/);
    if (numbered) {
      flushParagraph();
      if (!list || list.tag !== 'ol') { flushList(); list = { tag: 'ol', items: [] }; }
      list.items.push(numbered[1]);
      continue;
    }

    flushList();
    paragraph.push(line.trim());
  }
  flush();
  return out.join('\n');
}

/** Wrap rendered markdown in the same shell the report uses. */
export function page(title, bodyHtml, { home = 'index.html' } = {}) {
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(title)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inconsolata:wght@400;500;600&family=Inter:wght@400;500;600;700&display=swap">
<style>
  /* The Stellar Design System's own palette and type, as on the report. */
  :root {
    color-scheme: light;
    --gray-01: #fcfcfc; --gray-02: #f8f8f8; --gray-04: #ededed; --gray-06: #e2e2e2;
    --gray-09: #8f8f8f; --gray-11: #6f6f6f; --gray-12: #171717;
    --lilac-03: #f5f2ff; --lilac-09: #6e56cf; --lilac-11: #5746af;
    --red-11: #cd2b31;
    --page: var(--gray-01); --card: #ffffff; --sunken: var(--gray-02);
    --line: var(--gray-06); --line-soft: var(--gray-04);
    --ink: var(--gray-12); --muted: var(--gray-11); --faint: var(--gray-09);
    --brand: var(--lilac-09); --brand-ink: var(--lilac-11);
    --shadow: 0 1px 2px rgba(0, 0, 0, .04), 0 1px 3px rgba(0, 0, 0, .05);
    --r: 10px; --r-sm: 6px;
    --mono: Inconsolata, ui-monospace, SFMono-Regular, Menlo, monospace;
    --sans: Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  }
  @media (prefers-color-scheme: dark) {
    :root:not([data-theme="light"]) {
      color-scheme: dark;
      --gray-01: #161616; --gray-02: #1c1c1c; --gray-04: #282828; --gray-06: #343434;
      --gray-09: #707070; --gray-11: #a0a0a0; --gray-12: #ededed;
      --lilac-03: #251e40; --lilac-09: #6e56cf; --lilac-11: #9e8cfc;
      --red-11: #ff6369;
      --card: var(--gray-02); --sunken: var(--gray-04);
      --brand-ink: var(--lilac-11); --shadow: none;
    }
  }
  :root[data-theme="dark"] {
    color-scheme: dark;
    --gray-01: #161616; --gray-02: #1c1c1c; --gray-04: #282828; --gray-06: #343434;
    --gray-09: #707070; --gray-11: #a0a0a0; --gray-12: #ededed;
    --lilac-03: #251e40; --lilac-09: #6e56cf; --lilac-11: #9e8cfc;
    --red-11: #ff6369;
    --card: var(--gray-02); --sunken: var(--gray-04);
    --brand-ink: var(--lilac-11); --shadow: none;
  }
  body {
    background: var(--page); color: var(--ink); font-family: var(--sans);
    line-height: 1.65; -webkit-font-smoothing: antialiased;
    font-variant-numeric: tabular-nums;
  }
  p, li { overflow-wrap: anywhere; }
  .wrap {
    max-width: 54rem; margin: 0 auto;
    padding-left: max(20px, env(safe-area-inset-left, 0px));
    padding-right: max(20px, env(safe-area-inset-right, 0px));
    padding-block: 2.2rem 4rem;
  }
  nav { margin-bottom: 1.6rem; font-size: .86rem; }
  nav a {
    color: var(--muted); text-decoration: none; background: var(--card);
    border: 1px solid var(--line); border-radius: var(--r-sm);
    padding: .36rem .75rem; display: inline-block; box-shadow: var(--shadow);
  }
  nav a:hover { color: var(--ink); border-color: var(--gray-09); }
  h1 { font-size: 2rem; font-weight: 700; letter-spacing: -0.035em; margin: 0 0 1.3rem;
       line-height: 1.15; text-wrap: balance; }
  h2 { font-size: 1.3rem; font-weight: 600; letter-spacing: -0.02em; margin: 2.6rem 0 .6rem; }
  h3 { font-size: 1.02rem; font-weight: 600; margin: 1.7rem 0 .3rem; }
  p { margin: .75rem 0; max-width: 44rem; }
  code {
    font-family: var(--mono); font-size: .9em; color: var(--ink);
    background: var(--sunken); border: 1px solid var(--line);
    border-radius: 4px; padding: .08em .35em; overflow-wrap: anywhere;
  }
  pre {
    background: var(--card); border: 1px solid var(--line); border-radius: var(--r);
    padding: .95rem 1.1rem; overflow-x: auto; box-shadow: var(--shadow);
  }
  pre code { background: none; border: 0; padding: 0; font-size: .86rem; }
  a { color: var(--brand-ink); text-underline-offset: 3px; }
  table {
    border-collapse: collapse; width: 100%; font-size: .86rem; margin: 1.2rem 0;
    display: block; overflow-x: auto; background: var(--card);
    border: 1px solid var(--line); border-radius: var(--r); box-shadow: var(--shadow);
  }
  th, td { text-align: left; padding: .55rem .85rem;
           border-bottom: 1px solid var(--line-soft); min-width: 0; }
  thead th { background: var(--sunken); border-bottom: 1px solid var(--line);
             font-size: .8rem; font-weight: 500; color: var(--muted); }
  tbody tr:last-child td { border-bottom: 0; }
  td code { background: none; border: 0; padding: 0; color: var(--muted); }
  ul, ol { padding-left: 1.3rem; max-width: 44rem; }
  li { margin: .3rem 0; }
  hr { border: 0; border-top: 1px solid var(--line); margin: 2.2rem 0; }
  blockquote {
    margin: 1.2rem 0; padding: .85rem 1.1rem; background: var(--card);
    border: 1px solid var(--line); border-left: 3px solid var(--lilac-09);
    border-radius: var(--r); color: var(--muted); box-shadow: var(--shadow);
  }
  blockquote p { margin: .3rem 0; }
  strong { font-weight: 600; color: var(--ink); }
  img { max-width: 100%; }
</style>
<div class="wrap">
<nav><a href="${esc(home)}">&larr; the latest report</a></nav>
${bodyHtml}
</div>
</html>
`;
}
