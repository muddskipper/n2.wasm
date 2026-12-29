// Builds web/about.html from docs/how-it-works.md.
//   node tools/build_about.mjs
// LaTeX ($...$ inline, $$...$$ display) is rendered at build time with KaTeX, so the finished
// page needs no JavaScript and no CDN: only web/vendor/katex (CSS + woff2 fonts, copied here).
// Citations like [1] or [2, 3] link to the numbered list under "## References".

import katex from 'katex';
import { marked } from 'marked';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const slug = (t) =>
  t.replace(/<[^>]+>/g, '').replace(/^\d+\.\s*/, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function tex(src, display) {
  try {
    return katex.renderToString(src.trim(), { displayMode: display, throwOnError: true, strict: 'ignore', output: 'htmlAndMathml' });
  } catch (e) {
    throw new Error(`LaTeX error in "${src.trim().slice(0, 60)}": ${e.message}`);
  }
}

/** Markdown -> HTML with math rendered; code spans and blocks are never touched by the math pass. */
function convert(md) {
  const code = [];
  md = md.replace(/```[\s\S]*?```|`[^`\n]+`/g, (m) => `ZZCODE${code.push(m) - 1}ZZ`);
  const math = [];
  md = md.replace(/\$\$([\s\S]+?)\$\$/g, (_, s) => `ZZMATH${math.push(tex(s, true)) - 1}ZZ`);
  md = md.replace(/\$([^\s$](?:[^$\n]*?[^\s$])?)\$/g, (_, s) => `ZZMATH${math.push(tex(s, false)) - 1}ZZ`);
  md = md.replace(/ZZCODE(\d+)ZZ/g, (_, i) => code[i]);
  let html = marked.parse(md);
  html = html.replace(/<p>\s*(ZZMATH\d+ZZ)\s*<\/p>/g, '$1').replace(/ZZMATH(\d+)ZZ/g, (_, i) => math[i]);
  return html;
}

/** Turn [1] / [2, 3] / [4-6] into links, outside code and math. */
function linkCitations(html) {
  let skip = 0;
  return html
    .split(/(<[^>]+>)/)
    .map((tok) => {
      if (tok.startsWith('<')) {
        if (/^<(code|pre)\b/.test(tok)) skip++;
        else if (/^<\/(code|pre)>/.test(tok)) skip--;
        else if (/class="katex/.test(tok)) skip += 0;
        return tok;
      }
      if (skip > 0) return tok;
      return tok.replace(/\[(\d+(?:\s*[,–-]\s*\d+)*)\]/g, (m, list) => {
        const parts = list.split(/(\s*[,–-]\s*)/);
        return '[' + parts.map((p) => (/^\d+$/.test(p) ? `<a href="#ref-${p}">${p}</a>` : p)).join('') + ']';
      });
    })
    .join('');
}

export function renderDoc(md) {
  md = md.replace(/\r\n/g, '\n');
  const t = md.match(/^\s*#\s+(.+)\n/);
  const title = t ? t[1].trim() : '';
  if (t) md = md.slice(t[0].length);
  // an optional one-liner between the title and the abstract: **The abstract's abstract.** ...
  let tldrMd = '';
  const s = md.match(/^\s*\*\*The abstract's abstract\.\*\*\s*([^\n]+)\n/);
  if (s) {
    tldrMd = s[1];
    md = md.slice(s[0].length);
  }
  let abstractMd = '';
  const a = md.match(/^\s*((?:>.*\n?)+)/);
  if (a) {
    abstractMd = a[1].replace(/^>\s?/gm, '');
    md = md.slice(a[0].length);
  }
  let body = convert(md);
  const toc = [];
  body = body.replace(/<h2>([\s\S]*?)<\/h2>/g, (_, h) => {
    const id = slug(h) || `s${toc.length + 1}`;
    toc.push({ id, text: h.replace(/<[^>]+>/g, '') });
    return `<h2 id="${id}">${h}</h2>`;
  });
  body = body.replace(/<h3>([\s\S]*?)<\/h3>/g, (_, h) => `<h3 id="${slug(h)}">${h}</h3>`);
  // number the reference list items so citations can point at them
  const r = body.indexOf('<h2 id="references"');
  if (r >= 0) {
    let n = 0;
    body = body.slice(0, r) + body.slice(r).replace(/<li>/g, () => `<li id="ref-${++n}">`);
  }
  body = linkCitations(body);
  const abstract = abstractMd ? linkCitations(convert(abstractMd)) : '';
  const tldr = tldrMd ? convert(tldrMd) : '';
  return { title, tldr, abstract, body, toc };
}

const CSS = `
:root { --ink:#1b1b1f; --dim:#5d5d66; --rule:#c9c9d0; --accent:#8a4b0f; --bg:#fbfaf7; --code:#f1eee7; }
* { box-sizing:border-box; }
html { scroll-behavior:smooth; scroll-padding-top:1rem; }
body { margin:0; background:var(--bg); color:var(--ink); font:18px/1.62 "Source Serif 4","Charter","Iowan Old Style","Palatino Linotype",Georgia,serif; }
a { color:var(--accent); text-decoration-thickness:1px; text-underline-offset:2px; }
nav.top { display:flex; gap:1.2rem; justify-content:space-between; padding:.7rem 1.4rem; border-bottom:1px solid var(--rule); font:600 .8rem/1 system-ui,sans-serif; letter-spacing:.04em; text-transform:uppercase; }
nav.top a { text-decoration:none; }
.layout { display:grid; grid-template-columns:minmax(0,1fr); max-width:76rem; margin:0 auto; padding:0 1.4rem 4rem; }
@media (min-width:1100px) { .layout { grid-template-columns:15rem minmax(0,44rem); gap:3.5rem; } }
aside.toc { display:none; font:.82rem/1.5 system-ui,sans-serif; }
@media (min-width:1100px) { aside.toc { display:block; position:sticky; top:1.5rem; align-self:start; padding-top:3.2rem; } }
aside.toc b { display:block; margin-bottom:.5rem; letter-spacing:.06em; text-transform:uppercase; color:var(--dim); font-size:.72rem; }
aside.toc a { display:block; padding:.18rem 0; color:var(--ink); text-decoration:none; }
aside.toc a:hover { color:var(--accent); }
header.title { text-align:center; padding:3rem 0 1.4rem; }
header.title h1 { font-size:2.05rem; line-height:1.2; margin:0 0 .6rem; font-weight:600; }
header.title .meta { font:.85rem system-ui,sans-serif; color:var(--dim); }
.abstract { margin:0 0 2.2rem; padding:1rem 1.3rem; border-top:1px solid var(--rule); border-bottom:1px solid var(--rule); font-size:.95rem; line-height:1.55; }
.abstract::before { content:"Abstract"; display:block; font:700 .72rem system-ui,sans-serif; letter-spacing:.1em; text-transform:uppercase; color:var(--dim); margin-bottom:.35rem; }
.abstract p { margin:.4rem 0; }
.tldr { max-width:33rem; margin:0 auto 2rem; text-align:center; font-size:1.28rem; line-height:1.42; font-style:italic; text-wrap:balance; }
.tldr::before { content:"The abstract\\2019s abstract"; display:block; font:700 .72rem system-ui,sans-serif; letter-spacing:.1em; text-transform:uppercase; color:var(--dim); margin-bottom:.45rem; }
.tldr p { margin:0; }
article { hyphens:auto; }
article p { margin:.85rem 0; text-align:justify; }
h2 { font-size:1.35rem; margin:2.6rem 0 .5rem; padding-bottom:.25rem; border-bottom:1px solid var(--rule); font-weight:600; }
h3 { font-size:1.05rem; margin:1.6rem 0 .2rem; font-style:italic; font-weight:600; }
code { font:.84em/1.4 "Cascadia Mono",Consolas,ui-monospace,monospace; background:var(--code); padding:.08em .3em; border-radius:3px; }
pre { background:var(--code); padding:.8rem 1rem; overflow-x:auto; border-radius:4px; font-size:.82rem; }
pre code { background:none; padding:0; }
.katex-display { margin:1.1rem 0; overflow-x:auto; overflow-y:hidden; padding:.15rem 0; }
.katex { font-size:1.06em; }
table { border-collapse:collapse; margin:1.2rem auto; font-size:.88rem; line-height:1.4; }
thead th { border-top:2px solid var(--ink); border-bottom:1px solid var(--ink); text-align:left; padding:.4rem .8rem; }
tbody td { padding:.3rem .8rem; vertical-align:top; }
tbody tr:last-child td { border-bottom:2px solid var(--ink); }
figure { margin:1.8rem 0; }
figure svg { width:100%; height:auto; display:block; }
figcaption { font-size:.86rem; line-height:1.45; color:var(--dim); margin-top:.5rem; text-align:left; }
figcaption b { color:var(--ink); }
figure img { display:block; width:100%; height:auto; }
figure.pair { display:grid; grid-template-columns:1fr 1fr; gap:.4rem 1.2rem; align-items:start; }
figure.pair figcaption { grid-column:1 / -1; }
figure.one img { max-width:27rem; margin:0 auto; }
figure.loop svg { max-width:27rem; margin:0 auto; }
@media (min-width:1100px) { figure.pair { margin-left:-1.5rem; margin-right:-1.5rem; } figure.pair figcaption { padding:0 1.5rem; } }
@media (max-width:560px) { figure.pair { grid-template-columns:1fr; } }
summary { cursor:pointer; color:var(--accent); text-decoration:underline; text-decoration-thickness:1px; text-underline-offset:2px; padding:.35rem 0; }
article > details > summary { font-size:1rem; }
footer .ai { margin:.7rem 0 0; }
ol.refs, h2#references + ol { font-size:.88rem; line-height:1.45; padding-left:1.6rem; }
h2#references + ol li { margin:.35rem 0; padding-left:.2rem; }
li:target { background:#fff4d6; }
blockquote { margin:1rem 0; padding:.1rem 1rem; border-left:3px solid var(--rule); color:var(--dim); }
footer { margin-top:3rem; padding-top:1rem; border-top:1px solid var(--rule); font:.8rem/1.5 system-ui,sans-serif; color:var(--dim); }
@media (max-width:700px) { table { display:block; overflow-x:auto; } thead th, tbody td { padding-left:.5rem; padding-right:.5rem; } article p { text-align:left; } code { overflow-wrap:anywhere; } .katex-display > .katex > .katex-html { width:max-content; min-width:100%; padding-right:2.6em; } .katex-display { font-size:.93em; } }
@media print { nav.top, aside.toc { display:none; } body { background:#fff; font-size:11pt; } .layout { display:block; padding:0; } a { color:inherit; } }
`;

/** Give each local PNG its width and height, so the text does not jump while pictures load. */
function sizeImages(html, webDir) {
  return html.replace(/<img src="(?:\.\.\/web\/)?(figures\/[^"]+\.png)"/g, (_, src) => {
    const png = readFileSync(join(webDir, src));
    return `<img src="${src}" width="${png.readUInt32BE(16)}" height="${png.readUInt32BE(20)}" loading="lazy" decoding="async"`;
  });
}

// How AI was used. The wording is the author's and still being settled: change it only with their word.
const AI_NOTE = `Did AI make this? Yes, with me. I make a lot of things myself, and I understand what's happening in the rest pretty well. Built with Claude Code.`;

export function page({ title, tldr, abstract, body, toc }) {
  const tocHtml = toc.map((t) => `<a href="#${t.id}">${t.text}</a>`).join('');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title.replace(/\*/g, '')}</title>
<link rel="stylesheet" href="vendor/katex/katex.min.css">
<style>${CSS}</style></head>
<body>
<nav class="top"><a href="index.html">&larr; Live simulation</a><span>Technical note</span></nav>
<div class="layout">
<aside class="toc"><b>Contents</b>${tocHtml}</aside>
<main>
<header class="title"><h1>${title.replace(/\*(.+?)\*/g, '<i>$1</i>')}</h1><div class="meta">A 302-neuron <i>C. elegans</i> connectome simulation in Rust, WebAssembly and WebGL2</div></header>
${tldr ? `<div class="tldr">${tldr}</div>` : ''}
${abstract ? `<div class="abstract">${abstract}</div>` : ''}
<article>
${body}
</article>
<footer>Wiring data: Cook et al., <i>Nature</i> 571, 63&ndash;71 (2019), from the file in OpenWorm's <a href="https://github.com/openworm/ConnectomeToolbox">ConnectomeToolbox</a>. Neuron positions: OpenWorm's <a href="https://github.com/openworm/c302">c302</a>. Both OpenWorm repositories are under the MIT licence (<a href="vendor/openworm/LICENSE-ConnectomeToolbox.txt">ConnectomeToolbox</a>, <a href="vendor/openworm/LICENSE-c302.txt">c302</a>). Mathematics typeset with KaTeX (<a href="vendor/katex/LICENSE">MIT licence</a>). Worm recordings in the figures: Schafer lab, Open Worm Movement Database, CC BY 4.0, resampled and rescaled (<a href="#appendix-b-every-number">list</a>).<p class="ai">${AI_NOTE}</p></footer>
</main>
</div>
</body></html>
`;
}

function vendorKatex() {
  const src = join(ROOT, 'node_modules/katex/dist');
  const dst = join(ROOT, 'web/vendor/katex');
  mkdirSync(join(dst, 'fonts'), { recursive: true });
  let css = readFileSync(join(src, 'katex.min.css'), 'utf8');
  css = css.replace(/,url\([^)]*?\.woff\) format\("woff"\)/g, '').replace(/,url\([^)]*?\.ttf\) format\("truetype"\)/g, '');
  writeFileSync(join(dst, 'katex.min.css'), css);
  for (const f of readdirSync(join(src, 'fonts'))) if (f.endsWith('.woff2')) copyFileSync(join(src, 'fonts', f), join(dst, 'fonts', f));
  copyFileSync(join(ROOT, 'node_modules/katex/LICENSE'), join(dst, 'LICENSE'));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const md = readFileSync(join(ROOT, 'docs/how-it-works.md'), 'utf8');
  writeFileSync(join(ROOT, 'web/about.html'), sizeImages(page(renderDoc(md)), join(ROOT, 'web')));
  vendorKatex();
  console.log('wrote web/about.html and web/vendor/katex');
}
