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
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500&family=IBM+Plex+Sans:wght@400;500;600&display=swap">
<style>
  /* The same system as the report: hairlines rather than cards, one hue kept
     for a reading that disagrees, and every measured value in the same
     monospace so that a column of them can be compared by eye. */
  :root {
    --bg: #fbfbfc; --surface: #ffffff; --fg: #15181d; --soft: #5e636d;
    --line: #dde0e6; --rule: #eceef2; --signal: #b5331c;
    --mono: "IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    --sans: "IBM Plex Sans", ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  }
  @media (prefers-color-scheme: dark) {
    :root:not([data-theme="light"]) {
      --bg: #0d0f12; --surface: #14171c; --fg: #e7e9ef; --soft: #8c929d;
      --line: #242931; --rule: #1b1f25; --signal: #ff7f61; color-scheme: dark;
    }
  }
  :root[data-theme="dark"] {
    --bg: #0d0f12; --surface: #14171c; --fg: #e7e9ef; --soft: #8c929d;
    --line: #242931; --rule: #1b1f25; --signal: #ff7f61; color-scheme: dark;
  }
  body {
    background: var(--bg); color: var(--fg); font-family: var(--sans);
    line-height: 1.65; font-variant-numeric: tabular-nums;
  }
  p, li { overflow-wrap: anywhere; }
  .wrap {
    max-width: 52rem; margin: 0 auto;
    padding-left: max(16px, env(safe-area-inset-left, 0px));
    padding-right: max(16px, env(safe-area-inset-right, 0px));
    padding-block: 3rem 4rem;
  }
  h1 {
    font-size: 1.9rem; font-weight: 600; letter-spacing: -0.03em;
    margin: 0 0 1.2rem; text-wrap: balance;
    border-bottom: 2px solid var(--fg); padding-bottom: .9rem;
  }
  h2 {
    font-size: 1rem; font-weight: 600; margin: 2.8rem 0 .7rem;
    letter-spacing: .01em; padding-top: .9rem; border-top: 1px solid var(--line);
  }
  h3 { font-size: .92rem; font-weight: 600; margin: 1.8rem 0 .4rem; }
  p { margin: .75rem 0; max-width: 40rem; }
  code {
    font-family: var(--mono); font-size: .85em; color: var(--fg);
    background: color-mix(in srgb, var(--soft) 10%, transparent);
    border-radius: 3px; padding: .05em .3em; overflow-wrap: anywhere;
  }
  pre {
    background: var(--surface); border: 1px solid var(--line); border-radius: 6px;
    padding: .85rem 1rem; overflow-x: auto;
  }
  pre code { background: none; padding: 0; font-size: .8rem; }
  a { color: var(--fg); text-decoration-color: var(--line); text-underline-offset: 3px; }
  a:hover { text-decoration-color: var(--fg); }
  table {
    border-collapse: collapse; width: 100%; font-size: .85rem; margin: 1.1rem 0;
    display: block; overflow-x: auto;
  }
  th, td { text-align: left; padding: .4rem .7rem; border-bottom: 1px solid var(--rule); min-width: 0; }
  thead th { border-bottom: 1px solid var(--line); }
  th {
    font-size: .68rem; font-weight: 500; text-transform: uppercase;
    letter-spacing: .07em; color: var(--soft);
  }
  td code { background: none; padding: 0; color: var(--soft); }
  ul, ol { padding-left: 1.3rem; max-width: 40rem; }
  li { margin: .3rem 0; }
  hr { border: 0; border-top: 1px solid var(--line); margin: 2rem 0; }
  blockquote {
    margin: 1.1rem 0; padding: .1rem 0 .1rem 1.1rem;
    border-left: 2px solid var(--line); color: var(--soft);
  }
  nav {
    font-size: .8rem; margin-bottom: 1.8rem;
  }
  nav a { color: var(--soft); text-decoration: none; border-bottom: 1px solid var(--line); }
  nav a:hover { color: var(--fg); border-bottom-color: var(--fg); }
  strong { font-weight: 600; }
  img { max-width: 100%; }
</style>
<div class="wrap">
<nav><a href="${esc(home)}">&larr; the latest report</a></nav>
${bodyHtml}
</div>
</html>
`;
}
