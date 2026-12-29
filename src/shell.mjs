// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// The window every published page lives in.
//
// The kit is a command you point at a node, so the site is the thing you would
// be looking at while it ran: a terminal window, with a server panel down its
// left side carrying the node's state, the readers it is talking to, and the
// meters. The report fills the pane with a console that replays the recorded
// run; the documents fill it with their text. One file holds the chrome so the
// pages cannot drift apart from each other.
//
// Nothing here invents a number. Everything the panel shows is read from the
// run result that was passed in, and when no result is available the panel
// says so rather than showing a plausible one.

import fs from 'node:fs';

const root = new URL('..', import.meta.url);
const shapeCount = JSON.parse(
  fs.readFileSync(new URL('corpus/shapes.json', root), 'utf8')).shapes.length;
const readerCount = fs.readdirSync(new URL('src/subjects/', root))
  .filter((f) => f.endsWith('.mjs')).length;

const ESCAPE = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESCAPE[c]);

// No web font is loaded: the pages use the platform's own faces, so there is no
// blocking request and nothing third-party on a page somebody may open offline.
export const REPO = 'https://github.com/DevofNemo/readback';

/** The notice the brand policy asks for, once on every page. */
const LEGAL = '&ldquo;Stellar&rdquo; is a trademark of the Stellar Development Foundation. '
  + 'Readback is independent software, not affiliated with, sponsored or endorsed by it.';

export const STYLE = `<style>
  /* A terminal window with a panel beside it. Panel chrome is set in the
     interface face; everything a machine said keeps the monospace it was
     printed in. Green agreed, red disagreed, amber wants attention. */
  :root {
    color-scheme: dark;
    --desk: #090a0e;
    --win: #0f1219;
    --bar: #1e232e;
    --bar-b: #171b24;
    --side: #12151d;
    --sunk: #0c0e14;
    --term: #06070b;
    --line: #222936;
    --line2: #323a4a;
    /* What a control is outlined with: 3:1 against the card behind it. */
    --edge: #687286;
    --fg: #ccd3de;
    --dim: #8a92a3;
    /* The dimmest text there is: at least 4.5:1 on every background it sits on. */
    --faint: #848c99;
    --acc: #a996f5;
    --ok: #3fd07e;
    --no: #ff5f57;
    --hi: #febc2e;
    --info: #5ac8fa;
    --mono: ui-monospace, SFMono-Regular, "SF Mono", Menlo, "IBM Plex Mono", Consolas, monospace;
    --ui: -apple-system, BlinkMacSystemFont, "Inter", system-ui, "Segoe UI", sans-serif;
    --r: 6px;
  }

  body {
    background:
      radial-gradient(900px 540px at 18% -8%, #1a1630 0%, rgba(26, 22, 48, 0) 62%),
      radial-gradient(720px 460px at 94% 4%, #10212b 0%, rgba(16, 33, 43, 0) 58%),
      var(--desk);
    background-attachment: fixed;
    color: var(--fg); font-family: var(--ui); font-size: 15px; line-height: 1.6;
    -webkit-font-smoothing: antialiased;
  }

  /* ---- the window ---- */
  .desk {
    max-width: 84rem; margin: 0 auto;
    padding-left: max(16px, env(safe-area-inset-left, 0px));
    padding-right: max(16px, env(safe-area-inset-right, 0px));
    padding-block: 1.4rem 2.4rem;
  }
  .win {
    background: var(--win); border: 1px solid #2a3140; border-radius: 11px;
    overflow: clip; box-shadow: 0 34px 70px -34px rgba(0, 0, 0, .9),
                                  0 2px 0 0 rgba(255, 255, 255, .03) inset;
  }
  .titlebar {
    position: sticky; top: 0; z-index: 8;
    display: grid; grid-template-columns: 5.4rem minmax(0, 1fr) auto; align-items: center;
    gap: .6rem; padding: .52rem .8rem;
    background: linear-gradient(180deg, var(--bar) 0%, var(--bar-b) 100%);
    border-bottom: 1px solid #0a0c11;
    box-shadow: 0 1px 0 rgba(255, 255, 255, .04) inset;
  }
  .lights { display: flex; gap: .45rem; }
  .lights i {
    width: .72rem; height: .72rem; border-radius: 50%; display: block;
    box-shadow: 0 0 0 1px rgba(0, 0, 0, .35) inset;
  }
  .lights .r { background: #ff5f57; }
  .lights .y { background: #febc2e; }
  .lights .g { background: #28c840; }
  .wtitle {
    text-align: center; font-size: .78rem; color: #aeb6c4; font-weight: 500;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
  .wtitle b { color: #dfe4ec; font-weight: 600; }
  .wmeta { font-family: var(--mono); font-size: .7rem; color: var(--faint); white-space: nowrap; }
  .tlinks { display: none; gap: .3rem; }
  .tlinks a { color: #dfe4ec; font-size: .78rem; padding: .25rem .5rem; border-radius: 5px;
              border: 1px solid var(--edge); text-decoration: none; }
  @media (max-width: 54rem) {
    .titlebar { grid-template-columns: 4rem minmax(0, 1fr) auto; }
    .wmeta { display: none; }
    .tlinks { display: flex; }
  }
  @media (max-width: 40rem) {
    .titlebar { grid-template-columns: minmax(0, 1fr) auto; }
    .lights { display: none; }
    .wtitle { text-align: left; }
  }

  /* Skips the panel, which a keyboard would otherwise walk on every page. */
  .skip {
    position: absolute; left: -9999px; top: 0; z-index: 20;
    background: var(--acc); color: #10101a; font-family: var(--ui); font-size: .85rem;
    font-weight: 600; padding: .5rem .9rem; border-radius: 0 0 var(--r) 0; text-decoration: none;
  }
  .skip:focus { left: 0; }
  /* The second one sits below the first so both are readable when focused. */
  .skip + .skip:focus { top: 2.6rem; }
  /* Said to a screen reader and not drawn: table captions, cell reasons, status. */
  .visually-hidden {
    position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0;
    overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0;
  }
  table.matrix th[scope="row"] { font-weight: 500; text-align: left; }
  .pane:focus { outline: none; }
  a:focus-visible, .why:focus-visible, [role="region"]:focus-visible,
  [role="log"]:focus-visible {
    outline: 2px solid var(--acc); outline-offset: 2px; border-radius: 3px;
  }
  .shell { display: grid; grid-template-columns: 15rem minmax(0, 1fr); align-items: start; }
  .pane { min-width: 0; padding: 1.5rem 1.6rem 2.2rem; }

  /* ---- the panel ---- */
  .side {
    background: var(--side); border-right: 1px solid var(--line);
    padding: 1rem .85rem 1.4rem; position: sticky; top: 2.3rem;
    max-height: calc(100vh - 5rem); overflow: auto; min-width: 0;
  }
  .sgroup { margin-bottom: 1.3rem; }
  .slabel {
    font-size: .7rem; letter-spacing: .09em; text-transform: uppercase;
    color: var(--faint); font-weight: 600; margin: 0 .3rem .45rem;
  }
  .srow {
    display: flex; align-items: center; gap: .45rem; padding: .22rem .3rem;
    font-family: var(--mono); font-size: .72rem; color: var(--dim); min-width: 0;
  }
  .srow b { color: var(--fg); font-weight: 500; overflow-wrap: break-word; }
  
  .shint { margin-left: auto; font-size: .72rem; color: var(--faint); text-align: right; }
  .srow b { flex: 0 1 auto; }
  .dot {
    width: .46rem; height: .46rem; border-radius: 50%; flex: none; background: var(--faint);
  }
  .dot.ok { background: var(--ok); box-shadow: 0 0 7px rgba(63, 208, 126, .55); }
  .dot.no { background: var(--no); box-shadow: 0 0 7px rgba(255, 95, 87, .5); }
  .dot.hi { background: var(--hi); }
  .dot.ac { background: var(--acc); }

  .meter { height: 3px; background: #1a2030; border-radius: 2px; margin: .35rem .3rem .75rem;
           overflow: hidden; }
  .meter i { display: block; height: 100%; background: var(--acc); width: 0;
             transition: width .25s linear; }
  .meter i.ok { background: var(--ok); }
  .mlab { display: flex; justify-content: space-between; gap: .5rem;
          font-family: var(--mono); font-size: .7rem; color: var(--faint); margin: 0 .3rem; }
  .mlab b { color: var(--dim); font-weight: 500; }

  /* The panel says what each page is for, grouped by what a visitor is doing. */
  nav.pages { display: flex; flex-direction: column; gap: 0; }
  .pgroup { margin: .85rem 0; }
  .plabel {
    font-size: .7rem; letter-spacing: .09em; text-transform: uppercase;
    color: var(--faint); font-weight: 600; margin: 0 .45rem .3rem;
  }
  nav.pages a {
    display: flex; align-items: baseline; gap: .5rem; padding: .3rem .45rem;
    border-radius: 5px; color: var(--dim); text-decoration: none; min-width: 0;
  }
  nav.pages a .dot { position: relative; top: -.1em; }
  nav.pages a .pl {
    min-width: 0; font-size: .79rem; color: var(--fg); display: block;
    overflow: hidden; text-overflow: ellipsis;
  }
  nav.pages a .pn {
    display: block; font-style: normal; font-size: .7rem; color: var(--faint);
    line-height: 1.35; margin-top: .05rem;
  }
  nav.pages a:hover { background: #1a1f2b; }
  nav.pages a:hover .pl { color: #fff; }
  nav.pages a[aria-current="page"] { background: #1c2130; }
  nav.pages a[aria-current="page"] .pl { color: #fff; }
  nav.pages a[aria-current="page"] .dot { background: var(--acc); }
  nav.pages a.cta .dot { background: var(--acc); box-shadow: 0 0 7px rgba(169, 150, 245, .5); }
  nav.pages a.cta .pl { color: #e9e4ff; }

  /* What a visitor can do here. */
  .who { margin: 1.4rem 0 1.1rem; }
  .found {
    font-size: .9rem; color: var(--fg); line-height: 1.6; margin: 0 0 1rem;
    padding-left: .8rem; border-left: 2px solid var(--acc);
  }
  .found b { color: #eef1f6; }
  .roles {
    display: grid; grid-template-columns: repeat(3, 1fr); gap: .7rem;
  }
  .role {
    border: 1px solid var(--line); border-radius: var(--r); padding: .7rem .8rem;
    background: var(--sunk); display: flex; flex-direction: column; gap: .35rem;
  }
  .role b { font-size: .9rem; color: #eef1f6; font-weight: 600; }
  .role span { font-size: .82rem; color: var(--dim); line-height: 1.5; }
  .role a { color: var(--acc); }
  @media (max-width: 44rem) { .roles { grid-template-columns: 1fr; } }
  .ways {
    display: grid; gap: .6rem; margin: 0 0 1.9rem;
    grid-template-columns: repeat(auto-fit, minmax(min(15rem, 100%), 1fr));
  }
  .way {
    background: linear-gradient(180deg, #171427 0%, var(--sunk) 100%);
    border: 1px solid #2e2947; border-top: 2px solid var(--acc);
    border-radius: var(--r); padding: .8rem .9rem; min-width: 0;
    display: flex; flex-direction: column; gap: .3rem; position: relative;
  }
  .way b { font-size: .92rem; color: #eef1f6; font-weight: 600; }
  .way span { font-size: .82rem; color: var(--dim); line-height: 1.5; flex: 1; }
  .way a {
    font-family: var(--mono); font-size: .74rem; text-decoration: none; color: var(--acc);
    margin-top: .2rem;
  }
  /* The whole card is the target, not only the line of text in it. */
  .way a::after { content: ""; position: absolute; inset: 0; }
  .way:hover { border-color: var(--acc); }
  .way a:hover { color: #cabdff; text-decoration: underline; }

  /* On a narrow screen the panel would fill the first screen, so it moves below
     the pane and the title bar links to it. */
  @media (max-width: 54rem) {
    .shell { grid-template-columns: minmax(0, 1fr); }
    .pane { order: 1; padding: 1.2rem 1.1rem 1.6rem; }
    .side {
      order: 2; position: static; max-height: none; border-right: 0;
      border-top: 1px solid var(--line); padding-top: 1.1rem;
      display: grid; grid-template-columns: repeat(auto-fit, minmax(11rem, 1fr));
      gap: 0 1.2rem; align-content: start;
    }
  }

  /* ---- the status strip ---- */
  .statusbar {
    display: flex; flex-wrap: wrap; align-items: center; gap: .3rem 1.1rem;
    padding: .5rem .9rem; border-top: 1px solid var(--line); background: var(--sunk);
    font-family: var(--mono); font-size: .7rem; color: var(--faint);
  }
  .statusbar .chip { display: flex; align-items: center; gap: .38rem; white-space: nowrap; }
  .statusbar .chip b { color: var(--fg); font-weight: 600; }
  .statusbar .chip b.bad { color: var(--no); }
  /* Sixty-four characters do not fit a phone, so the hash wraps. */
  .statusbar .grow { margin-left: auto; overflow-wrap: anywhere; white-space: normal; }
  .statusbar .barlabel {
    color: var(--faint); text-transform: uppercase; letter-spacing: .07em;
    font-size: .7rem; font-weight: 600;
  }

  /* ---- the console ---- */
  .console {
    background: var(--term); border: 1px solid var(--line); border-radius: 8px;
    margin: 0 0 1.5rem; overflow: hidden;
  }
  .console .tb {
    display: flex; align-items: center; gap: .5rem; flex-wrap: wrap;
    padding: .45rem .6rem; background: #0b0d13; border-bottom: 1px solid var(--line);
  }
  .console .tb .tt {
    font-family: var(--mono); font-size: .7rem; color: var(--faint); margin-right: auto;
    overflow-wrap: anywhere;
  }
  .btn {
    font: inherit; font-family: var(--mono); font-size: .7rem; color: var(--dim);
    background: #161b26; border: 1px solid var(--edge); border-radius: 5px;
    padding: .3rem .65rem; cursor: pointer; text-decoration: none;
  }
  .btn:hover { color: var(--fg); border-color: #465063; }
  .btn:focus-visible { outline: 2px solid var(--acc); outline-offset: 2px; }
  .console .out {
    height: 21rem; overflow: auto; padding: .7rem .8rem .9rem;
    font-family: var(--mono); font-size: .73rem; line-height: 1.85;
    scrollbar-width: thin;
  }
  @media (max-width: 40rem) { .console .out { height: 16rem; font-size: .7rem; } }
  .l[hidden] { display: none; }
  .l { display: grid; grid-template-columns: 3.6rem 6.2rem minmax(0, 1fr) 3.9rem;
       gap: 0 .7rem; align-items: baseline; }
  /* 4.5:1 on the console's darker ground. */
  .l .ix { color: #707884; }
  .l .su { color: var(--info); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .l .ms { color: var(--dim); overflow-wrap: anywhere; min-width: 0; }
  .l .vd { text-align: right; font-weight: 600; }
  .l.req .ms { color: #6f7889; }
  .l.res.ok .ms { color: #b9c2d0; }
  .l.res.ok .vd { color: var(--ok); }
  .l.res.no .ms { color: #ffb4ae; }
  .l.res.no .vd { color: var(--no); }
  .l.res.hi .vd { color: var(--hi); }
  .l.sys { color: var(--faint); }
  .l.sys .ms { color: var(--faint); }
  .l.sys.done .ms { color: var(--acc); }
  .l .hl { color: var(--hi); }
  /* The four columns do not fit a phone, so the line runs as one sentence. */
  @media (max-width: 44rem) {
    .l { display: block; }
    .l .ix { display: none; }
    .l .su, .l .ms, .l .vd { display: inline; }
    .l .su { margin-right: .35rem; }
    .l .vd { margin-left: .35rem; }
    .l .su:empty, .l .vd:empty { display: none; }
  }
  .cursor {
    display: inline-block; width: .5em; height: 1em; background: var(--acc);
    vertical-align: -.14em; animation: blink 1.05s steps(1) infinite;
  }
  @keyframes blink { 50% { opacity: 0; } }
  @media (prefers-reduced-motion: reduce) { .cursor { animation: none; } }

  /* ---- headings and prose in the pane ---- */
  h1 { font-size: 1.6rem; font-weight: 600; letter-spacing: -0.02em; line-height: 1.2;
       margin: 0 0 .5rem; text-wrap: balance; color: #eef1f6; }
  .pitch { color: var(--dim); max-width: 44rem; margin: 0 0 1.4rem; font-size: .95rem; }
  .pitch b { color: var(--fg); font-weight: 600; }
  /* Shown only inside noscript, where the page's own tools cannot run. */
  .pitch.nojs {
    border: 1px solid var(--line); border-left: 3px solid var(--acc);
    border-radius: 4px; padding: .8rem 1rem; margin-bottom: 2rem;
  }
  h2 {
    font-size: 1.02rem; font-weight: 600; letter-spacing: -0.005em; color: #e6eaf1;
    margin: 2.6rem 0 .7rem; padding-top: 1.1rem; border-top: 1px solid var(--line);
    text-wrap: balance; display: flex; align-items: baseline; gap: .5rem;
  }
  h2::before {
    content: "▸"; content: "▸" / ""; color: var(--acc); font-size: .72em; font-family: var(--mono);
  }
  p { margin: .75rem 0; max-width: 44rem; font-size: .9rem; color: #b9c1cf; }
  a { color: var(--acc); text-underline-offset: 3px; }
  /* An XDR path is one long token, and the window clips what does not fit. */
  code { font-family: var(--mono); font-size: .86em; color: var(--hi);
         background: #151a24; padding: .08em .34em; border-radius: 4px;
         overflow-wrap: anywhere; }

  .figcap { font-family: var(--mono); font-size: .7rem; color: var(--faint);
            margin: -1.2rem 0 1.6rem; max-width: 46rem; }

  .runline { display: flex; flex-wrap: wrap; gap: .2rem 1.3rem; margin: 0;
             font-family: var(--mono); font-size: .72rem; color: var(--faint); }
  .runline span { white-space: nowrap; }

  /* ---- panel cards, stats, tables ---- */
  .stats {
    display: grid; gap: 1px; margin: 1.1rem 0 1.5rem; background: var(--line);
    grid-template-columns: repeat(auto-fit, minmax(9.5rem, 1fr));
    border: 1px solid var(--line); border-radius: var(--r); overflow: hidden;
  }
  .stat { padding: .7rem .85rem; background: var(--sunk); min-width: 0; }
  .stat .k { font-family: var(--mono); font-size: .7rem; color: var(--faint);
             display: block; letter-spacing: .05em; text-transform: uppercase; }
  .stat .n { font-family: var(--mono); font-size: 1.35rem; font-weight: 600; display: block;
             margin-top: .1rem; line-height: 1.3; font-variant-numeric: tabular-nums;
             color: #eef1f6; }
  .stat .n.bad { color: var(--no); }
  .stat .s { font-size: .76rem; color: var(--dim); display: block; line-height: 1.4;
             overflow-wrap: anywhere; margin-top: .05rem; }

  .card { background: var(--sunk); border: 1px solid var(--line); border-radius: var(--r);
          margin: .9rem 0; overflow: hidden; }
  .card > .chead { padding: .7rem .9rem; border-bottom: 1px solid var(--line);
                   background: #10131a; }
  .card > .chead .t { font-weight: 600; font-size: .9rem; margin: 0; color: #e6eaf1; }
  .card > .chead .d { color: var(--faint); font-family: var(--mono); font-size: .71rem;
                      margin: .2rem 0 0; overflow-wrap: anywhere; }
  .card > .cbody { padding: .85rem .9rem; }
  .card > .cbody.flush { padding: 0; }

  .echo .row {
    display: grid; grid-template-columns: minmax(7rem, 10rem) minmax(0, 1fr);
    gap: .15rem 1.1rem; padding: .6rem .9rem; border-bottom: 1px solid var(--line);
    align-items: baseline;
  }
  .echo .row:last-child { border-bottom: 0; }
  .echo .row.origin { background: #11141c; }
  .echo .who { font-family: var(--mono); font-size: .74rem; color: var(--info);
               overflow-wrap: anywhere; }
  .echo .row.origin .who { color: var(--dim); }
  .echo .said { font-family: var(--mono); font-size: .96rem; font-weight: 600;
                overflow-wrap: anywhere; font-variant-numeric: tabular-nums; color: #e6eaf1; }
  .echo .row.origin .said { font-size: 1.15rem; color: var(--hi); }
  .echo .said.off { color: var(--no); }
  .echo .note { grid-column: 2; font-size: .8rem; color: var(--dim); margin-top: .15rem; }
  @media (max-width: 38rem) {
    .echo .row { grid-template-columns: minmax(0, 1fr); gap: .25rem; }
    .echo .note { grid-column: 1; }
    .echo .said { font-size: .9rem; }
    .echo .row.origin .said { font-size: 1.02rem; }
  }

  .v { font-family: var(--mono); font-size: .7rem; white-space: nowrap; }
  .v.handled { color: var(--ok); }
  .v.wrong { color: var(--no); font-weight: 700; }
  .v.crashed { color: var(--hi); }
  /* Three reasons a cell holds no verdict, told apart by word and by colour. */
  .v.undefined { color: var(--faint); }
  .v.raw { color: var(--info); }
  .v.none { color: #c9b27c; }
  .v.unmeasured { color: var(--faint); font-style: italic; }
  /* A build that rejects the input is safe, and has not read it correctly either. */
  .v.refused { color: #35a566; font-style: italic; }
  .mark { font-family: var(--mono); font-size: .86em; color: var(--ok); }
  .mark.off { color: var(--no); }
  .legend { display: flex; flex-wrap: wrap; gap: .3rem 1.2rem; font-size: .8rem;
            color: var(--dim); margin: .3rem 0 .8rem; }

  /* A cell with no verdict is a control: pressing it says why. */
  .why { background: #171c28; border: 0; cursor: pointer; margin: -.3rem -.4rem;
         padding: .3rem .4rem; min-width: 1.9rem; text-align: left; border-radius: 3px; }
  .why:hover, .why[aria-pressed="true"] { background: #252c3b; }
  html:not(.js) .why { cursor: default; }
  html:not(.js) .whybar { display: none; }
  .whybar { margin: 0; max-width: none; padding: .6rem .9rem; min-height: 2.9rem;
            border-top: 1px solid var(--line2); background: #10131a; font-size: .8rem;
            position: sticky; bottom: 0; z-index: 4; }
  .card.m { overflow: clip; }
  .whybar b { color: #eef1f6; font-family: var(--mono); font-weight: 600; }

  /* Positioned, so that text hidden from sight is clipped with the row it is in. */
  .mwrap { position: relative; overflow-x: auto; max-width: 100%; border: 1px solid var(--line);
           border-radius: var(--r); background: var(--sunk); }
  .card .mwrap { border: 0; border-radius: 0; max-height: 76vh; overflow: auto; }
  table.matrix { border-collapse: collapse; width: 100%; font-family: var(--mono);
                 font-size: .72rem; }
  table.matrix th, table.matrix td { padding: .3rem .7rem; text-align: left;
    border-bottom: 1px solid #1a2029; }
  /* The reader names stay put while rows scroll, and the shape id while columns
     scroll. The name column scrolls away. */
  table.matrix tbody th:first-child, table.matrix td:first-child {
    position: sticky; left: 0; background: var(--sunk); z-index: 1; }
  table.matrix thead th:first-child { position: sticky; left: 0; z-index: 3; }
  table.matrix thead th { background: #10131a; border-bottom: 1px solid var(--line2);
    font-weight: 500; font-size: .7rem; color: var(--dim); position: sticky; top: 0;
    letter-spacing: .04em; text-transform: uppercase; }
  .m th:first-child { width: 4.5rem; }
  .m th:nth-child(2) { width: 38%; }
  @media (max-width: 44rem) {
    .m th, .m td { padding-inline: .5rem !important; }
    .m .sname { min-width: 6.6rem; font-size: .72rem; }
  }
  .sid a { color: inherit; }
  .sid { white-space: nowrap; color: var(--acc); font-weight: 500; }
  .sname { color: #b9c1cf; font-family: var(--ui); font-size: .78rem; overflow-wrap: anywhere; }
  .m .sname { overflow-wrap: normal; }
  .m .sname .hash { white-space: nowrap; }
  tr.grp td { background: #10131a; border-bottom: 1px solid var(--line2);
    font-weight: 600; font-size: .7rem; color: var(--dim); letter-spacing: .05em;
    text-transform: uppercase; }
  tbody tr:hover td { background: #121620; }
  
  /* Dimmed only while the replay runs, so the matrix is readable without it. */
  /* Without script the replay controls would do nothing, so they are not shown. */
  html:not(.js) [data-act] { display: none; }
  html.js .m.replaying .v { opacity: .55; transition: opacity .18s linear; }
  html.js .m.replaying .v.lit { opacity: 1; }
  html.js .m .v.hit { background: rgba(169, 150, 245, .22); border-radius: 3px; }
  @media (prefers-reduced-motion: reduce) {
    html.js .m.replaying .v { opacity: 1; }
  }

  .finding { background: var(--sunk); border: 1px solid var(--line); border-radius: var(--r);
             padding: .85rem .95rem; margin: .85rem 0; }
  .finding.alert { border-left: 3px solid var(--no); }
  @media (max-width: 44rem) {
    .finding dl { grid-template-columns: minmax(0, 1fr) !important; gap: 0 !important; }
    .finding dd { padding-bottom: .4rem; }
  }
  .finding .top { display: flex; flex-wrap: wrap; gap: .3rem .7rem; align-items: baseline;
                  margin-bottom: .6rem; }
  .fid { font-family: var(--mono); font-size: .74rem; font-weight: 600; color: var(--dim); }
  .finding.alert .fid { color: var(--no); }
  .ftitle { font-weight: 600; font-size: .92rem; color: #e6eaf1; }
  .tags { font-family: var(--mono); font-size: .7rem; color: var(--faint); }
  .finding dl { display: grid; grid-template-columns: minmax(6rem, max-content) minmax(0, 1fr);
    gap: .3rem 1rem; margin: 0; font-size: .84rem; }
  .finding dt { font-family: var(--mono); color: var(--faint); font-size: .7rem;
                letter-spacing: .04em; text-transform: uppercase; padding-top: .3em; }
  .finding dd { margin: 0; min-width: 0; overflow-wrap: anywhere; color: #b9c1cf; }
  .finding p { max-width: 46rem; margin: .3rem 0; }
  .hash { font-family: var(--mono); font-size: .72rem; word-break: break-all;
          overflow-wrap: anywhere; color: var(--faint); }
  /* Every transaction hash opens the record it was measured from. */
  a.hash.tx { color: var(--dim); text-decoration-color: var(--line2); }
  a.hash.tx:hover { color: var(--acc); }
  .bad { color: var(--no); }

  .tally { display: grid; gap: 1px; margin: .9rem 0 1.2rem; background: var(--line);
           grid-template-columns: repeat(auto-fit, minmax(8rem, 1fr));
           border: 1px solid var(--line); border-radius: var(--r); overflow: hidden; }
  .tally div { padding: .6rem .8rem; background: var(--sunk); min-width: 0; }
  .tally b { display: block; font-family: var(--mono); font-size: 1.15rem; font-weight: 600;
             line-height: 1.3; font-variant-numeric: tabular-nums; color: #eef1f6; }
  .tally b.bad { color: var(--no); }
  .tally small { display: block; font-family: var(--mono); font-size: .7rem;
                 color: var(--faint); letter-spacing: .03em; }

  .attest { background: var(--sunk); border: 1px solid var(--line); border-radius: var(--r);
            padding: .85rem .95rem; margin-top: 2.4rem; font-family: var(--mono);
            font-size: .72rem; color: var(--dim); overflow-wrap: anywhere; line-height: 1.95; }
  .attest b { color: var(--fg); font-weight: 600; }
  footer { margin-top: 1.1rem; font-size: .76rem; color: var(--faint); }
  footer.statusbar { margin: 0; }
  .legal { flex-basis: 100%; margin: .2rem 0 0; max-width: none; color: var(--faint);
           font-family: var(--ui); font-size: .74rem; }

  /* ---- the first screen ---- */
  .result { font-size: 1rem; color: var(--fg); max-width: 46rem; margin: 0 0 .8rem;
            padding-left: .8rem; border-left: 3px solid var(--ok); }
  .result.bad { border-left-color: var(--no); color: var(--fg); }
  .result b { color: #eef1f6; }
  .pane pre.cmd { margin: .9rem 0 .7rem; max-width: 46rem; }
  .pane pre.cmd code { white-space: pre-wrap; }
  .go { display: flex; flex-wrap: wrap; gap: .5rem; margin: 0 0 1rem; }
  .go .btn { font-size: .78rem; padding: .4rem .8rem; color: #e9e4ff; }
  .narrow { display: none; }
  @media (max-width: 44rem) { .narrow { display: inline; } }
  .small { font-size: .8rem; color: var(--faint); max-width: 46rem; }

  /* ---- the try page: a form that looks like the panel it sits in ---- */
  .sel {
    font: inherit; font-family: var(--mono); font-size: .78rem; color: var(--fg);
    background: var(--term); border: 1px solid var(--edge); border-radius: var(--r);
    padding: .4rem .5rem; width: 100%; max-width: 32rem;
  }
  .ask { margin: .9rem 0 1rem; }
  .ask .q { font-size: .95rem; color: #e6eaf1; margin: 0 0 .6rem; max-width: 44rem; }
  .ask dl.meta {
    display: grid; grid-template-columns: minmax(7rem, max-content) minmax(0, 1fr);
    gap: .25rem .9rem; margin: 0;
  }
  .ask dl.meta dt { font-family: var(--mono); font-size: .7rem; color: var(--faint);
                    letter-spacing: .04em; text-transform: uppercase; padding-top: .25em; }
  .ask dl.meta dd { margin: 0; min-width: 0; font-family: var(--mono); font-size: .74rem;
                    color: var(--dim); overflow-wrap: anywhere; }
  .ask dl.meta dd a.txlink { color: var(--acc); }
  /* Below this width the two columns do not both fit, so they stack. */
  @media (max-width: 30rem) {
    .ask dl.meta { grid-template-columns: minmax(0, 1fr); gap: 0 0; }
    .ask dl.meta dt { padding-top: .5em; }
    .ask dl.meta dd { padding-bottom: .15em; }
  }
  .flab { display: block; font-family: var(--mono); font-size: .7rem; color: var(--faint);
          letter-spacing: .04em; text-transform: uppercase; margin: 0 0 .3rem; }
  textarea {
    font: inherit; font-family: var(--mono); font-size: .76rem; line-height: 1.7;
    color: var(--fg); background: var(--term); border: 1px solid var(--edge);
    border-radius: var(--r); padding: .6rem .7rem; width: 100%; resize: vertical;
    /* Without this the padding and border push the box past its card. */
    box-sizing: border-box;
  }
  textarea:focus-visible, .sel:focus-visible { outline: 2px solid var(--acc); outline-offset: 1px; }
  textarea::placeholder { color: var(--faint); opacity: 1; }
  /* A phone zooms the page when a field under 16px takes focus. */
  @media (pointer: coarse) { textarea, .sel { font-size: 16px; } }
  .row { display: flex; flex-wrap: wrap; gap: .4rem; margin: .7rem 0 0; }
  .graded { margin-top: 1rem; border-top: 1px solid var(--line); padding-top: .9rem; }
  .vhead { display: flex; flex-wrap: wrap; align-items: baseline; gap: .5rem .9rem; }
  .vhead .v { font-size: .86rem; }
  .graded .detail { font-size: .86rem; color: var(--dim); margin: .5rem 0 0; max-width: 44rem; }
  .graded .detail.bad { color: var(--no); }
  .graded .detail em { color: var(--dim); font-style: italic; }
  .cmp {
    display: grid; grid-template-columns: minmax(6rem, max-content) minmax(0, 1fr);
    gap: .3rem .9rem; margin: .8rem 0 0; font-family: var(--mono); font-size: .76rem;
  }
  .cmpk { color: var(--faint); }
  .cmpv { overflow-wrap: anywhere; color: var(--fg); }
  .cmpv.hi { color: var(--hi); }
  .cmpv.ok { color: var(--ok); }
  .cmpv.no { color: var(--no); }
  .btn[disabled], .btn[aria-disabled="true"] { opacity: .5; cursor: default; }

  /* ---- dropping source on the page ---- */
  .drop {
    display: flex; flex-wrap: wrap; align-items: center; gap: .6rem .8rem;
    border: 1px dashed var(--edge); border-radius: var(--r); background: var(--term);
    padding: .8rem .9rem; margin: 0 0 .9rem;
  }
  .drop.over { border-color: var(--acc); background: #141225; }
  .dhint { font-family: var(--mono); font-size: .72rem; color: var(--faint); }
  @media (pointer: coarse) { .dhint .drag { display: none; } }
  .lf { border-top: 1px solid var(--line); padding-top: .8rem; margin-top: .8rem; }
  .lf:first-child { border-top: 0; padding-top: 0; margin-top: 0; }
  .lf .lwhere { font-family: var(--mono); font-size: .74rem; color: var(--acc); }
  .lf .lcheck { font-family: var(--mono); font-size: .7rem; color: var(--faint);
                letter-spacing: .04em; text-transform: uppercase; margin-left: .5rem; }
  .lf .lsnip { font-family: var(--mono); font-size: .76rem; color: var(--hi);
               margin: .3rem 0 .35rem; overflow-wrap: anywhere; }
  .lf .lsays { font-size: .86rem; color: #b9c1cf; margin: 0; max-width: 46rem; }
  .lf .lsure { font-size: .82rem; color: var(--dim); margin: .3rem 0 0; max-width: 46rem; }
  .lf .lsure b { color: var(--faint); font-weight: 500; }

  /* ---- the documents, in the same pane ---- */
  .pane h3 { font-size: .88rem; font-weight: 600; color: #dde3ec; margin: 1.5rem 0 .25rem; }
  .pane ul, .pane ol { padding-left: 1.2rem; max-width: 44rem; color: #b9c1cf; font-size: .9rem; }
  .pane li { margin: .28rem 0; overflow-wrap: anywhere; }
  .pane pre {
    background: var(--term); border: 1px solid var(--line); border-radius: var(--r);
    padding: .75rem .85rem; overflow-x: auto; margin: .9rem 0;
  }
  .pane pre code { background: none; padding: 0; color: #b9c2d0; font-size: .74rem;
                   line-height: 1.8; }
  .pane blockquote {
    margin: 1rem 0; padding: .65rem .9rem; background: var(--sunk);
    border: 1px solid var(--line); border-left: 3px solid var(--acc);
    border-radius: var(--r); color: var(--dim); max-width: 44rem; font-size: .88rem;
  }
  .pane blockquote p { margin: .25rem 0; }
  .pane hr { border: 0; border-top: 1px solid var(--line); margin: 2rem 0; }
  .pane strong { color: #e6eaf1; font-weight: 600; }
  .pane img { max-width: 100%; }
  .twrap {
    margin: 1rem 0; overflow-x: auto; background: var(--sunk);
    border: 1px solid var(--line); border-radius: var(--r);
  }
  .twrap table { border-collapse: collapse; width: 100%; font-family: var(--mono);
                 font-size: .72rem; }
  .twrap th, .twrap td { text-align: left; padding: .35rem .7rem;
                         border-bottom: 1px solid #1a2029; }
  .twrap thead tr { background: #10131a; }
  .twrap thead th { border-bottom: 1px solid var(--line2); font-size: .7rem; font-weight: 500;
                    color: var(--dim); letter-spacing: .04em; text-transform: uppercase; }
  .twrap thead th:empty { padding-block: .18rem; }
  .twrap tbody tr:last-child td { border-bottom: 0; }
  .twrap td code { background: none; padding: 0; color: var(--acc); font-size: inherit; }
  .twrap td code { overflow-wrap: break-word; }
  .twrap td:first-child code { white-space: nowrap; }
  .twrap td:nth-child(2) > code:only-child { overflow-wrap: normal; }
  .twrap td:last-child code { overflow-wrap: anywhere; }
  .twrap td:last-child:not(:first-child) { min-width: 6rem; }
  .twrap:has(td code) td:nth-child(n+3):last-child { min-width: 11rem; }

  .pane { overflow-wrap: break-word; }
  /* A linked section and a focused control clear the title bar. */
  html { scroll-padding-block: 3.5rem 1rem; -webkit-text-size-adjust: 100%; }

  @media print {
    :root { color-scheme: light; --win: #fff; --side: #fff; --sunk: #fff; --term: #fff;
            --fg: #111; --dim: #333; --faint: #444; --acc: #3d2b9e; --ok: #14662f;
            --no: #a3140c; --hi: #7a5200; --info: #0b5677; --line: #bbb; --line2: #999; }
    body, .win { background: #fff; box-shadow: none; }
    .win { border: 0; overflow: visible; }
    .side, .titlebar, .console, .statusbar .chip, .whybar, .skip, .go { display: none; }
    .shell { display: block; }
    .pane h1, .pane h2, .pane h3, .pane b, .pane strong, .ftitle, .stat .n, .tally b,
    .chead .t { color: #111; }
    .pane p, .pane li, .pane dd, .pane pre code, .sname { color: #222; }
    code, .way, .role, .attest, table.matrix th, table.matrix td, .twrap thead tr,
    .chead { background: #fff !important; }
    .card .mwrap { max-height: none; overflow: visible; }
    .m .v { opacity: 1 !important; }
    .finding, .way, .role, tr { break-inside: avoid; }
  }
</style>`;

export const PAGES = [
  {
    label: 'what this run found',
    items: [
      {
        href: 'index.html',
        label: 'conformance run',
        note: `${shapeCount} shapes against ${readerCount} readers`,
        // The sentence a link preview shows.
        description: 'A conformance test kit for software that reads the Stellar ledger. '
          + `${shapeCount} rare but valid transactions, each carrying the answer the ledger `
          + `recorded, measured against ${readerCount} independent readers.`,
      },
      {
        href: 'hardening.html',
        label: 'hardening guide',
        note: 'what to fix, and how it bites',
        description: 'How ledger-reading software gets unusual transactions wrong, organised '
          + 'by how the mistakes happen, with the shape that produced each one.',
      },
      {
        href: 'limits.html',
        label: 'limits',
        note: 'what this does not do',
        description: 'What this kit does not do, which answers it did not grade and why, and '
          + 'which shapes are captured in part.',
      },
      {
        href: 'withdrawn.html',
        label: 'withdrawn findings',
        note: 'what it got wrong',
        description: 'The findings this project published and withdrew, why each was wrong, and '
          + 'the same mechanisms on the public network.',
      },
    ],
  },
  {
    label: 'use it on your own software',
    items: [
      {
        href: 'try.html',
        label: 'grade an answer',
        note: 'paste what your indexer said',
        cta: true,
        description: 'Run your indexer, paste what it answered, and get the verdict this kit '
          + 'would have given it. Runs in your browser with nothing installed.',
      },
      {
        href: 'try.html#lint-go-source',
        label: 'lint Go source',
        note: 'three mistakes, in your browser',
        cta: true,
      },
      {
        href: 'adapters.html',
        label: 'measure your own',
        note: 'wire your reader in, 20 lines',
        description: 'How to put your own ledger reader on the conformance matrix. No network '
          + 'and no account needed: the fixtures carry the bytes and the answer.',
      },
    ],
  },
  {
    label: 'what it rests on',
    items: [
      { href: 'evidence.html', label: 'evidence', note: 'where the answers come from',
        description: 'Where the transactions came from, what the expected answers rest on, '
          + 'which known defects the kit reproduces, and when each was measured.' },
      { href: 'corpus.html', label: 'corpus', note: `the ${shapeCount} shapes, and what each asks`,
        description: `The ${shapeCount} transaction shapes, what each one asks, and the answer the ledger holds.` },
      { href: 'coverage.html', label: 'coverage', note: 'what it reaches, and what it misses',
        description: 'What the corpus reaches of the XDR definitions, and what it does not.' },
      { href: 'manifest.html', label: 'manifest', note: 'per protocol change',
        description: 'Every protocol change this corpus rests on, which shapes cover it, and which of its union arms no shape reaches.' },
      { href: 'protocol.html', label: 'protocol diff', note: 'what the last protocol added',
        description: 'What the last protocol added to the XDR, and whether this corpus reaches it.' },
      { href: 'linter.html', label: 'linter', note: 'what it found, and got wrong',
        description: 'A Go linter for three ingestion mistakes, what it found in a real indexer, and where it was wrong.' },
      { href: 'sightings-catalogue.html', label: 'sightings', note: 'the 18 the RFP names',
        description: 'The eighteen reported defects the request for proposals names, and what could be established about each.' },
      { href: 'mutation.html', label: 'mutation', note: 'whether the checks would notice',
        description: 'Breaking the measuring code on purpose, one operator at a time, to find out which of its lines no check in this repository is holding.' },
      { href: 'cold.html', label: 'cold code', note: 'what nothing here runs',
        description: 'The lines of this project that no process reached across a whole release '
          + 'chain run, and what each of the three areas means.' },
      { href: 'candidates.html', label: 'next version', note: 'considered, not yet added',
        description: 'Shapes and checks considered for the next version, and why they are not in this one.' },
      { href: 'security.html', label: 'reporting', note: 'what happens to a finding',
        description: 'How findings are handled, what is held back, and where this project stands on its own.' },
      { href: 'result.json', label: 'result.json', note: 'the run, unformatted' },
    ],
  },
];

/** Every page, flat, for anything that does not care about the grouping. */
export const ALL_PAGES = PAGES.flatMap((g) => g.items);

/**
 * Everything above the page's own content, in one place.
 *
 * The icon is an inline SVG, so it costs no request: the logo's two chevrons,
 * which are the part of it that survives at sixteen pixels.
 */
// Where this site is served from. Needed because og:image has to be an
// absolute URL: a link preview is fetched by somebody else's server, which has
// no page to resolve a relative path against. A fork changes this line.
export const SITE = 'https://devofnemo.github.io/readback';

export function head({ title, description = '', themeColor = '#0f1219', href = '' }) {
  const icon = 'data:image/svg+xml,'
    + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">'
      + '<rect width="32" height="32" rx="6" fill="#0e0f11"/>'
      + '<path d="M8 10l5.5 6-5.5 6" fill="none" stroke="#59ca6b" stroke-width="3.6"'
      + ' stroke-linecap="round" stroke-linejoin="round"/>'
      + '<path d="M24 10l-5.5 6 5.5 6" fill="none" stroke="#fa8c33" stroke-width="3.6"'
      + ' stroke-linecap="round" stroke-linejoin="round"/></svg>');
  const meta = description
    ? `<meta name="description" content="${esc(description)}">
<meta property="og:description" content="${esc(description)}">
<meta name="twitter:description" content="${esc(description)}">
`
    : '';
  // The picture a link preview shows. It carries no figure, because a number
  // inside a PNG is one no check here can read.
  const card = `<meta property="og:image" content="${SITE}/social.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="Readback, a conformance test kit for software that reads the Stellar ledger">
<meta name="twitter:image" content="${SITE}/social.png">
`;
  const canonical = href ? `<meta property="og:url" content="${SITE}/${esc(href)}">\n` : '';
  return `<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="dark">
<meta name="theme-color" content="${esc(themeColor)}">
<title>${esc(title)}</title>
${meta}${card}${canonical}<meta property="og:title" content="${esc(title)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Readback">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<link rel="icon" href="${icon}">
${STYLE}
<script>document.documentElement.className = 'js';</script>`;
}

/** The state the panel reports, taken from a run result. */
export function panelState(result) {
  if (!result) return null;
  return {
    network: result.network,
    decoder: String(result.derived_by ?? '').replace(/\s*\(.*\)$/, ''),
    corpus: `${result.corpus_version} · ${String(result.corpus_digest ?? '').slice(0, 8)}`,
    started: String(result.started ?? '').replace('T', ' ').replace(/\..*$/, 'Z'),
    hash: result.result_hash,
    tally: result.tally,
    subjects: (result.subjects ?? []).map((s) => ({
      id: s.id, version: s.version ?? 'a running service',
    })),
    live: (result.measurement?.live_subjects ?? []),
  };
}

function sidebar(current, st) {
  const pages = PAGES.map((group) => {
    const links = group.items.map((p) => {
      const here = p.href === current;
      const cls = p.cta ? ' class="cta"' : '';
      return `      <a href="${esc(p.href)}"${cls}${here ? ' aria-current="page"' : ''}>`
        + `<i class="dot" aria-hidden="true"></i><span class="pl">${esc(p.label)}`
        + `<em class="pn">${esc(p.note ?? '')}</em></span></a>`;
    }).join('\n');
    return `    <div class="pgroup">\n      <div class="plabel">${esc(group.label)}</div>\n`
      + `${links}\n    </div>`;
  }).join('\n');

  const nav = `  <div class="sgroup">
    <div class="slabel">pages</div>
    <nav class="pages" id="pages" aria-label="Pages">
      <a href="${REPO}"><i class="dot" aria-hidden="true"></i><span class="pl">Source on GitHub`
    + `<em class="pn">clone it, run it</em></span></a>
${pages}
    </nav>
  </div>`;

  if (!st) {
    return `<aside class="side" id="sitenav" tabindex="-1" aria-label="Run status">
  <div class="sgroup">
    <div class="slabel">node</div>
    <div class="srow"><i class="dot"></i> no run loaded</div>
  </div>
${nav}
</aside>`;
  }

  const t = st.tally;
  const pc = (n, d) => (d ? Math.round((n / d) * 100) : 0);
  const readers = st.subjects.map((s) => {
    const live = st.live.includes(s.id);
    // The word carries the distinction and the dot repeats it.
    const how = live ? 'asked live' : 'stored bytes';
    return `    <div class="srow"><i class="dot ${live ? 'hi' : 'ok'}" aria-hidden="true"></i>`
      + `<b>${esc(s.id)}</b><span class="shint">${esc(how)}</span></div>`;
  }).join('\n');

  return `<aside class="side" id="sitenav" tabindex="-1" aria-label="Run status">
  <div class="sgroup">
    <div class="slabel">node</div>
    <div class="srow"><i class="dot ok"></i><b>${esc(st.network)}</b></div>
    <div class="srow"><i class="dot ac"></i><b>${esc(st.decoder)}</b></div>
    <div class="srow"><i class="dot"></i>corpus ${esc(st.corpus)}</div>
  </div>
  <div class="sgroup">
    <div class="slabel">readers</div>
${readers}
  </div>
  <div class="sgroup">
    <div class="slabel">coverage</div>
    <div class="mlab"><span>measured</span><b data-meter-label="measured">${t.measured}/${t.cells}</b></div>
    <div class="meter"><i data-meter="measured" style="width:${pc(t.measured, t.cells)}%"></i></div>
    <div class="mlab"><span>agreed</span><b data-meter-label="agreed">${t.handled}/${t.measured}</b></div>
    <div class="meter"><i class="ok" data-meter="agreed" style="width:${pc(t.handled, t.measured)}%"></i></div>
  </div>
${nav}
  <div class="sgroup">
    <div class="slabel">run</div>
    <div class="srow"><i class="dot"></i>${esc(st.started)}</div>
    <div class="srow"><i class="dot"></i>${esc(String(st.hash).slice(0, 16))}&hellip;</div>
  </div>
</aside>`;
}

/** Everything above the page's own content. */
export function shellOpen({ title, window: win, meta = '', current = '', state = null }) {
  // Two skip links, because on a narrow screen the panel is below the pane and
  // reaching it would mean tabbing past the whole page.
  return `<a class="skip" href="#content">Skip to the page</a>
<a class="skip" href="#sitenav">Skip to the navigation</a>
<div class="desk">
<div class="win">
  <header class="titlebar">
    <span class="lights" aria-hidden="true"><i class="r"></i><i class="y"></i><i class="g"></i></span>
    <span class="wtitle">${win}</span>
    <span class="wmeta">${esc(meta)}</span>
    <nav class="tlinks" aria-label="Shortcuts"><a href="#pages">Pages</a><a href="${REPO}">Source</a></nav>
  </header>
  <div class="shell">
${sidebar(current, state)}
    <main class="pane" id="content" tabindex="-1">
`;
}

/**
 * A box that scrolls is a tab stop with a name; one that fits is neither. Not
 * every browser makes a scrolling box focusable by itself.
 */
const SCROLLABLE = `<script>
(function () {
  function mark() {
    var heads = document.querySelectorAll('.pane h1, .pane h2, .pane h3');
    document.querySelectorAll('.pane .mwrap, .pane .twrap, .pane pre, .pane .out').forEach(function (box) {
      var scrolls = box.scrollWidth > box.clientWidth + 1 || box.scrollHeight > box.clientHeight + 1;
      if (!scrolls) { if (box.dataset.named) box.removeAttribute('tabindex'); return; }
      box.tabIndex = 0;
      if (box.hasAttribute('role')) return;
      var under = '';
      heads.forEach(function (h) {
        if (h.compareDocumentPosition(box) & 4) under = h.textContent.trim();
      });
      box.dataset.named = '1';
      box.setAttribute('role', 'region');
      box.setAttribute('aria-label', (box.tagName === 'PRE' ? 'code: ' : 'table: ') + under);
    });
  }
  mark();
  window.addEventListener('resize', mark);
}());
</script>
`;

/** Everything below it, including the status strip along the bottom. */
export function shellClose(state) {
  const st = state;
  // The label tells these figures, from the published run, from the ones a page
  // that runs its own measurement shows above them.
  const bar = st
    ? `${st.label ? `<span class="chip barlabel">${esc(st.label)}</span>` : ''}
    <span class="chip"><i class="dot ok"></i>handled <b data-count="handled">${st.tally.handled}</b></span>
    <span class="chip"><i class="dot no"></i>wrong <b data-count="wrong" class="${st.tally.wrong ? 'bad' : ''}">${st.tally.wrong}</b></span>
    <span class="chip"><i class="dot hi"></i>crashed <b data-count="crashed">${st.tally.crashed}</b></span>
    <span class="chip"><i class="dot"></i>not covered <b data-count="undefined">${st.tally.undefined}</b></span>
    <span class="chip grow">result ${esc(st.hash)}</span>`
    : '<span class="chip">readback</span>';
  return `    </main>
  </div>
  <footer class="statusbar">
    ${bar}
    <p class="legal">${LEGAL}</p>
  </footer>
</div>
</div>
${SCROLLABLE}`;
}
