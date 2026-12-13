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
      out.push(`<div class="twrap"><table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead>`
        + `<tbody>${body.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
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
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;600;700&family=Source+Serif+4:ital,wght@0,400;0,600;0,700;1,400&display=swap">
<style>
  /* The report's system, carried to the documents. Prose is set in the text
     serif, and everything a machine produced or names keeps the monospace it
     was printed in: code, tables, identifiers, paths. */
  :root {
    color-scheme: light;
    --bg: #faf9fc; --panel: #ffffff; --sunken: #f3f2f7;
    --line: #e5e2ee; --line-bright: #d0cbe0;
    --fg: #17161c; --dim: #5c586b; --faint: #8a8699;
    --acc: #6e56cf; --ok: #1b7f4f; --no: #bf3329; --hi: #875706;
    --mono: "IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    --serif: "Source Serif 4", Charter, "Iowan Old Style", Georgia, serif;
    --r: 4px;
  }
  @media (prefers-color-scheme: dark) {
    :root:not([data-theme="light"]) {
      color-scheme: dark;
      --bg: #101016; --panel: #16161f; --sunken: #13131b;
      --line: #272634; --line-bright: #3b3950;
      --fg: #dcdae5; --dim: #9a96ab; --faint: #6e6a81;
      --acc: #a996f5; --ok: #7fd6a0; --no: #ff7a70; --hi: #e8c46e;
    }
  }
  :root[data-theme="dark"] {
    color-scheme: dark;
    --bg: #101016; --panel: #16161f; --sunken: #13131b;
    --line: #272634; --line-bright: #3b3950;
    --fg: #dcdae5; --dim: #9a96ab; --faint: #6e6a81;
    --acc: #a996f5; --ok: #7fd6a0; --no: #ff7a70; --hi: #e8c46e;
  }
  body {
    background: var(--bg); color: var(--fg); font-family: var(--serif);
    font-size: 17px; line-height: 1.65; -webkit-font-smoothing: antialiased;
  }
  p, li { overflow-wrap: anywhere; }
  .wrap {
    max-width: 42rem; margin: 0 auto;
    padding-left: max(18px, env(safe-area-inset-left, 0px));
    padding-right: max(18px, env(safe-area-inset-right, 0px));
    padding-block: 2.6rem 4.5rem;
  }
  nav { margin-bottom: 2.2rem; font-family: var(--mono); font-size: .78rem; }
  nav a {
    color: var(--dim); text-decoration: none; background: var(--panel);
    border: 1px solid var(--line); border-radius: var(--r);
    padding: .3rem .6rem; display: inline-block;
  }
  nav a:hover { color: var(--acc); border-color: var(--line-bright); }
  h1 {
    font-size: 2.2rem; font-weight: 700; letter-spacing: -0.021em; margin: 0 0 1.4rem;
    line-height: 1.15; text-wrap: balance;
  }
  h2 {
    font-size: 1.4rem; font-weight: 600; letter-spacing: -0.015em; line-height: 1.25;
    margin: 3rem 0 .7rem; padding-top: 1.4rem; border-top: 1px solid var(--line);
    text-wrap: balance;
  }
  h2::before {
    content: "§ "; font-family: var(--mono); font-size: .72em; font-weight: 400;
    color: var(--acc); letter-spacing: 0;
  }
  h3 { font-size: 1.08rem; font-weight: 600; margin: 1.9rem 0 .35rem; }
  p { margin: .9rem 0; }
  code { font-family: var(--mono); font-size: .86em; color: var(--fg);
         background: var(--sunken); padding: .08em .35em; border-radius: 3px;
         overflow-wrap: anywhere; }
  pre {
    background: var(--sunken); border: 1px solid var(--line); border-radius: var(--r);
    padding: .95rem 1.05rem; overflow-x: auto; margin: 1.1rem 0;
  }
  pre code { color: var(--fg); font-size: .8rem; background: none; padding: 0;
             line-height: 1.75; }
  a { color: var(--acc); text-underline-offset: 3px; }
  .twrap {
    margin: 1.3rem 0; overflow-x: auto; background: var(--panel);
    border: 1px solid var(--line); border-radius: var(--r);
  }
  table {
    border-collapse: collapse; width: 100%; font-family: var(--mono); font-size: .78rem;
  }
  th, td { text-align: left; padding: .45rem .8rem; border-bottom: 1px solid var(--line);
           min-width: 0; }
  thead tr { background: var(--sunken); }
  thead th { border-bottom: 1px solid var(--line-bright);
             font-size: .74rem; font-weight: 500; color: var(--dim); letter-spacing: .02em; }
  thead th:empty { padding-block: .2rem; }
  tbody tr:last-child td { border-bottom: 0; }
  td code { background: none; padding: 0; color: var(--acc); }
  ul, ol { padding-left: 1.3rem; }
  li { margin: .35rem 0; }
  hr { border: 0; border-top: 1px solid var(--line); margin: 2.4rem 0; }
  blockquote {
    margin: 1.3rem 0; padding: .8rem 1.1rem; background: var(--sunken);
    border: 1px solid var(--line); border-left: 3px solid var(--acc);
    border-radius: var(--r); color: var(--dim);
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
