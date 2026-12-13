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
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;600;700&display=swap">
<style>
  /* The same terminal as the report. Long prose in monospace needs a short
     measure and a generous line height, which is what the body rules do. */
  :root {
    color-scheme: dark;
    --bg: #0c0d10; --panel: #121419; --sunken: #0f1115;
    --line: #22252c; --line-bright: #333845;
    --fg: #d6dae0; --dim: #8b93a1; --faint: #5b6270;
    --ok: #8fd98f; --no: #ff6b63; --hi: #e6c86e; --acc: #7fd1a0;
    --mono: "IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    --r: 6px;
  }
  @media (prefers-color-scheme: light) {
    :root:not([data-theme="dark"]) {
      color-scheme: light;
      --bg: #fbfaf7; --panel: #ffffff; --sunken: #f4f2ee;
      --line: #e2ded5; --line-bright: #cfc9bc;
      --fg: #1c1d20; --dim: #5f6470; --faint: #8b8f99;
      --ok: #1f7a46; --no: #c0362c; --hi: #8a6512; --acc: #1f7a5c;
    }
  }
  :root[data-theme="light"] {
    color-scheme: light;
    --bg: #fbfaf7; --panel: #ffffff; --sunken: #f4f2ee;
    --line: #e2ded5; --line-bright: #cfc9bc;
    --fg: #1c1d20; --dim: #5f6470; --faint: #8b8f99;
    --ok: #1f7a46; --no: #c0362c; --hi: #8a6512; --acc: #1f7a5c;
  }
  body {
    background: var(--bg); color: var(--fg); font-family: var(--mono);
    font-size: 15px; line-height: 1.8; -webkit-font-smoothing: antialiased;
  }
  p, li { overflow-wrap: anywhere; }
  .wrap {
    max-width: 50rem; margin: 0 auto;
    padding-left: max(18px, env(safe-area-inset-left, 0px));
    padding-right: max(18px, env(safe-area-inset-right, 0px));
    padding-block: 2rem 4rem;
  }
  nav { margin-bottom: 1.8rem; font-size: .84rem; }
  nav a {
    color: var(--dim); text-decoration: none; background: var(--panel);
    border: 1px solid var(--line); border-radius: var(--r);
    padding: .25rem .6rem; display: inline-block;
  }
  nav a:hover { color: var(--fg); border-color: var(--line-bright); }
  h1 {
    font-size: 1.55rem; font-weight: 700; letter-spacing: -0.02em; margin: 0 0 1.3rem;
    line-height: 1.3; text-wrap: balance;
  }
  h1::before { content: "$ "; color: var(--acc); font-weight: 400; }
  h2 { font-size: 1.02rem; font-weight: 600; margin: 2.6rem 0 .6rem; }
  h2::before { content: "## "; color: var(--acc); font-weight: 400; }
  h3 { font-size: .95rem; font-weight: 600; margin: 1.8rem 0 .3rem; color: var(--dim); }
  h3::before { content: "### "; color: var(--faint); font-weight: 400; }
  p { margin: .8rem 0; max-width: 44rem; font-size: .92rem; }
  code { font-size: .92em; color: var(--hi); overflow-wrap: anywhere; }
  pre {
    background: var(--panel); border: 1px solid var(--line); border-radius: var(--r);
    padding: .9rem 1rem; overflow-x: auto;
  }
  pre code { color: var(--fg); font-size: .86rem; }
  a { color: var(--acc); text-underline-offset: 3px; }
  table {
    border-collapse: collapse; width: 100%; font-size: .84rem; margin: 1.2rem 0;
    display: block; overflow-x: auto;
    background: var(--panel); border: 1px solid var(--line); border-radius: var(--r);
  }
  th, td { text-align: left; padding: .4rem .8rem; border-bottom: 1px solid var(--line);
           min-width: 0; }
  thead th { background: var(--sunken); border-bottom: 1px solid var(--line-bright);
             font-size: .8rem; font-weight: 500; color: var(--dim); }
  tbody tr:last-child td { border-bottom: 0; }
  td code { color: var(--hi); }
  ul, ol { padding-left: 1.4rem; max-width: 44rem; }
  li { margin: .3rem 0; font-size: .92rem; }
  hr { border: 0; border-top: 1px solid var(--line); margin: 2.2rem 0; }
  blockquote {
    margin: 1.2rem 0; padding: .7rem 1rem; background: var(--panel);
    border: 1px solid var(--line); border-left: 3px solid var(--hi);
    border-radius: var(--r); color: var(--dim);
  }
  blockquote p { margin: .3rem 0; }
  strong { font-weight: 700; color: var(--fg); }
  img { max-width: 100%; }
</style>
<div class="wrap">
<nav><a href="${esc(home)}">&larr; the latest report</a></nav>
${bodyHtml}
</div>
</html>
`;
}
