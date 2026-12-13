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
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;600&family=IBM+Plex+Sans:wght@400;500;600&display=swap">
<style>
  /* The same panel grammar as the report, so the site reads as one device:
     magenta for a commanded value, red for a warning, amber for a caution,
     cyan for data, and everything normal quiet. */
  :root {
    color-scheme: dark;
    --panel: #0b0f15; --raised: #121923; --inset: #0e141c;
    --rule: #1e2834; --rule-bright: #2f3f52;
    --fg: #dbe4ef; --dim: #7a8a9d; --faint: #4d5c6e;
    --target: #e59ae0; --data: #6cc9dd; --warning: #ff5f52;
    --mono: "IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    --sans: "IBM Plex Sans", ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  }
  @media (prefers-color-scheme: light) {
    :root:not([data-theme="dark"]) {
      color-scheme: light;
      --panel: #f6f7f9; --raised: #ffffff; --inset: #eef1f5;
      --rule: #dde3ea; --rule-bright: #b9c4d0;
      --fg: #11161d; --dim: #5a6673; --faint: #8b97a5;
      --target: #a4329b; --data: #1a6f85; --warning: #c0271c;
    }
  }
  :root[data-theme="light"] {
    color-scheme: light;
    --panel: #f6f7f9; --raised: #ffffff; --inset: #eef1f5;
    --rule: #dde3ea; --rule-bright: #b9c4d0;
    --fg: #11161d; --dim: #5a6673; --faint: #8b97a5;
    --target: #a4329b; --data: #1a6f85; --warning: #c0271c;
  }
  body {
    background: var(--panel); color: var(--fg); font-family: var(--sans);
    line-height: 1.65; font-variant-numeric: tabular-nums;
  }
  p, li { overflow-wrap: anywhere; }
  .wrap {
    max-width: 54rem; margin: 0 auto;
    padding-left: max(16px, env(safe-area-inset-left, 0px));
    padding-right: max(16px, env(safe-area-inset-right, 0px));
    padding-block: 2rem 4rem;
  }
  nav { margin-bottom: 1.4rem; }
  nav a {
    font-family: var(--mono); font-size: .68rem; letter-spacing: .1em;
    text-transform: uppercase; text-decoration: none; color: var(--dim);
    border: 1px solid var(--rule); padding: .3rem .65rem; background: var(--inset);
  }
  nav a:hover { color: var(--fg); border-color: var(--rule-bright); }
  h1 {
    font-size: 1.8rem; font-weight: 600; letter-spacing: -0.03em;
    margin: 0 0 1.4rem; text-wrap: balance;
    border: 1px solid var(--rule); border-top: 2px solid var(--rule-bright);
    background: var(--raised); padding: 1.2rem 1.3rem;
  }
  h2 {
    font-family: var(--mono); font-size: .74rem; font-weight: 600;
    letter-spacing: .16em; text-transform: uppercase; color: var(--fg);
    margin: 2.8rem 0 .9rem; padding-bottom: .5rem;
    border-bottom: 1px solid var(--rule-bright);
  }
  h3 {
    font-family: var(--mono); font-size: .7rem; font-weight: 500;
    letter-spacing: .12em; text-transform: uppercase; color: var(--dim);
    margin: 1.8rem 0 .4rem;
  }
  p { margin: .8rem 0; max-width: 42rem; }
  code {
    font-family: var(--mono); font-size: .85em; color: var(--data);
    background: var(--inset); border: 1px solid var(--rule);
    border-radius: 2px; padding: .05em .3em; overflow-wrap: anywhere;
  }
  pre {
    background: var(--inset); border: 1px solid var(--rule);
    border-left: 3px solid var(--rule-bright);
    padding: .9rem 1.1rem; overflow-x: auto;
  }
  pre code { background: none; border: 0; padding: 0; font-size: .8rem; color: var(--fg); }
  a { color: var(--data); text-underline-offset: 3px; }
  table {
    border-collapse: collapse; width: 100%; font-size: .82rem; margin: 1.2rem 0;
    display: block; overflow-x: auto; border: 1px solid var(--rule);
    background: var(--raised);
  }
  th, td {
    text-align: left; padding: .45rem .75rem;
    border-bottom: 1px solid var(--rule); border-right: 1px solid var(--rule);
    min-width: 0;
  }
  th:last-child, td:last-child { border-right: 0; }
  thead th {
    background: var(--inset); border-bottom: 1px solid var(--rule-bright);
    font-family: var(--mono); font-size: .62rem; font-weight: 500;
    text-transform: uppercase; letter-spacing: .12em; color: var(--dim);
  }
  td code { background: none; border: 0; padding: 0; }
  ul, ol { padding-left: 1.3rem; max-width: 42rem; }
  li { margin: .3rem 0; }
  hr { border: 0; border-top: 1px solid var(--rule-bright); margin: 2.2rem 0; }
  blockquote {
    margin: 1.2rem 0; padding: .7rem 1rem;
    border: 1px solid var(--rule); border-left: 3px solid var(--target);
    background: var(--inset); color: var(--dim);
  }
  blockquote p { margin: .3rem 0; }
  strong { font-weight: 600; color: var(--fg); }
  img { max-width: 100%; }
</style>
<div class="wrap">
<nav><a href="${esc(home)}">&larr; the latest report</a></nav>
${bodyHtml}
</div>
</html>
`;
}
