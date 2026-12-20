// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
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

import { ALL_PAGES, head, shellOpen, shellClose } from '../src/shell.mjs';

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

    // An indented code block, which is markdown as much as a fenced one is.
    // Only fences were handled, so four spaces produced a paragraph: the
    // command list on the mutation page was published as one run-on line of
    // prose with every command inside it. The markdown looked right in an
    // editor and the page did not, which is the worst shape a defect can take
    // because nothing points at it.
    if (/^ {4}\S/.test(line) && !paragraph.length) {
      flush();
      const body = [];
      while (i < lines.length && (/^ {4}/.test(lines[i]) || /^\s*$/.test(lines[i]))) {
        // A trailing blank line belongs to whatever comes next, not to this.
        if (/^\s*$/.test(lines[i])
          && !(lines[i + 1] !== undefined && /^ {4}\S/.test(lines[i + 1]))) break;
        body.push(lines[i].replace(/^ {4}/, ''));
        i += 1;
      }
      i -= 1;
      out.push(`<pre><code>${esc(body.join('\n'))}</code></pre>`);
      continue;
    }

    if (/^\s*$/.test(line)) { flush(); continue; }

    // An HTML comment. The generators write one above each block they own, to
    // mark it as generated. It is a note to whoever edits the markdown, not
    // text for the page, and it used to be rendered as prose.
    if (/^\s*<!--/.test(line)) {
      flush();
      while (i < lines.length && !lines[i].includes('-->')) i += 1;
      continue;
    }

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

    // A blockquote. The renderer handled neither these nor HTML comments, so
    // hardening.md's review banner reached the published page as one run-on
    // paragraph beginning "<!-- generated: review status ... --> > **Not yet
    // reviewed** > >", with the markers in the middle of sentences. That page
    // is the one the home page sends indexer maintainers to first.
    const quoted = line.match(/^\s*>\s?(.*)$/);
    if (quoted) {
      flush();
      const body = [quoted[1]];
      while (i + 1 < lines.length) {
        const next = lines[i + 1].match(/^\s*>\s?(.*)$/);
        if (!next) break;
        body.push(next[1]);
        i += 1;
      }
      // Blank quoted lines separate paragraphs inside the quote.
      const paras = body.join('\n').split(/\n\s*\n/)
        .map((t) => t.trim()).filter(Boolean);
      out.push(`<blockquote>${paras.map((t) => `<p>${inline(t.replace(/\n/g, ' '))}</p>`).join('')}</blockquote>`);
      continue;
    }

    const bullet = line.match(/^\s*[-*]\s+(.*)$/);
    if (bullet) {
      flushParagraph();
      if (!list || list.tag !== 'ul') { flushList(); list = { tag: 'ul', items: [] }; }
      list.items.push(bullet[1]);
      continue;
    }

    // Before the continuation rule below, not after it. The continuation rule
    // matches any non-empty line that is not a heading or a table row, so while
    // a list was open it claimed numbered items too: "1. first\n2. second\n3.
    // third" rendered as a single item reading "first 2. second 3. third", and
    // a numbered list after a bulleted one was swallowed into the last bullet.
    // No page under docs/ uses an ordered list, which is why a renderer whose
    // own header says it handles lists has been shipping with them broken.
    const numbered = line.match(/^\s*\d+\.\s+(.*)$/);
    if (numbered) {
      flushParagraph();
      if (!list || list.tag !== 'ol') { flushList(); list = { tag: 'ol', items: [] }; }
      list.items.push(numbered[1]);
      continue;
    }

    // A wrapped list item continues the item above it. Without this, the
    // second line of any bullet that wrapped in the source closed the list and
    // opened a paragraph, so a promise in security.md rendered as a bullet
    // ending "came from a convenience library instead of the" with an orphan
    // line "canonical decoder." underneath it.
    if (list && line.trim() && !line.startsWith('#') && !line.trim().startsWith('|')) {
      list.items[list.items.length - 1] += ` ${line.trim()}`;
      continue;
    }

    flushList();
    paragraph.push(line.trim());
  }
  flush();
  return out.join('\n');
}

/** Wrap rendered markdown in the window the whole site lives in. */
export function page(title, bodyHtml, { current = "", state = null } = {}) {
  const page = ALL_PAGES.find((p) => p.href === current);
  return `<!doctype html>
<html lang="en">
${head({ title, description: page?.description ?? '', href: current })}
${shellOpen({
    title,
    window: `<b>readback</b> &middot; ${esc(title.replace(/ - Readback$/, ""))}`,
    meta: state ? `corpus ${esc(state.corpus)}` : "",
    current,
    state,
  })}
${bodyHtml}
${shellClose(state)}
</html>
`;
}
