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

import { ALL_PAGES, esc, head, shellOpen, shellClose } from '../src/shell.mjs';

/**
 * Inline spans. Code first, so that markup inside backticks stays literal. A
 * shape id set as code, `A1`, links to that shape unless it is already inside
 * a link.
 */
function inline(text, shapes) {
  const code = [];
  let out = text.replace(/(\[[^\]`]*)?`([^`]+)`/g, (_, inLink = '', body) => {
    const set = `<code>${esc(body)}</code>`;
    code.push(shapes.has(body) && !inLink ? `<a href="corpus.html#${body}">${set}</a>` : set);
    return `${inLink}\u0000${code.length - 1}\u0000`;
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

/**
 * @param {string} source
 * @param {{shapes?: Set<string>, anchor?: (heading: string) => string|null}} options
 *   shapes: ids to link to the corpus page. anchor: the id a heading gets, if any.
 */
export function renderMarkdown(source, { shapes = new Set(), anchor = () => null } = {}) {
  const inlined = (text) => inline(text, shapes);
  const lines = source.split('\n');
  const out = [];
  let paragraph = [];
  let list = null;

  const flushParagraph = () => {
    if (paragraph.length) {
      out.push(`<p>${inlined(paragraph.join(' '))}</p>`);
      paragraph = [];
    }
  };
  const flushList = () => {
    if (list) {
      out.push(`<${list.tag}>${list.items.map((i) => `<li>${inlined(i)}</li>`).join('')}</${list.tag}>`);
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

    // An HTML comment is a note to whoever edits the markdown, not page text.
    if (/^\s*<!--/.test(line)) {
      flush();
      while (i < lines.length && !lines[i].includes('-->')) i += 1;
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      flush();
      const level = heading[1].length;
      const id = anchor(heading[2]);
      out.push(`<h${level}${id ? ` id="${esc(id)}"` : ''}>${inlined(heading[2])}</h${level}>`);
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
      out.push(`<div class="twrap"><table><thead><tr>${head.map((c) => `<th scope="col">${inlined(c)}</th>`).join('')}</tr></thead>`
        + `<tbody>${body.map((r) => `<tr>${r.map((c) => `<td>${inlined(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      continue;
    }

    // A blockquote. Blank quoted lines separate its paragraphs.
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
      const paras = body.join('\n').split(/\n\s*\n/)
        .map((t) => t.trim()).filter(Boolean);
      out.push(`<blockquote>${paras.map((t) => `<p>${inlined(t.replace(/\n/g, ' '))}</p>`).join('')}</blockquote>`);
      continue;
    }

    const bullet = line.match(/^\s*[-*]\s+(.*)$/);
    if (bullet) {
      flushParagraph();
      if (!list || list.tag !== 'ul') { flushList(); list = { tag: 'ul', items: [] }; }
      list.items.push(bullet[1]);
      continue;
    }

    // Before the continuation rule below, which would claim a numbered item while
    // a list is open.
    const numbered = line.match(/^\s*\d+\.\s+(.*)$/);
    if (numbered) {
      flushParagraph();
      if (!list || list.tag !== 'ol') { flushList(); list = { tag: 'ol', items: [] }; }
      list.items.push(numbered[1]);
      continue;
    }

    // A wrapped list item continues the item above it.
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
