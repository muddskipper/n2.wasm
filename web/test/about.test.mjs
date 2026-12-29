import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { renderDoc } from '../../tools/build_about.mjs';

test('inline and display math render through KaTeX and leave no raw dollar delimiters', () => {
  const r = renderDoc(String.raw`# T

Text with $V_i$ inline.

$$
C\,\dot V = -g_L (V - E_L) \tag{1}
$$
`);
  assert.ok(r.body.includes('class="katex"'), 'inline math rendered');
  assert.ok(r.body.includes('katex-display'), 'display math rendered');
  assert.ok(!/\$/.test(r.body), 'no raw $ left');
  assert.ok(r.body.includes('tag{1}'), 'equation tag is carried into the rendered math');
});

test('math is not rendered inside code, and code text survives untouched', () => {
  const r = renderDoc('# T\n\nUse `a $x$ b` here.\n\n```\nlet s = $y$;\n```\n');
  assert.ok(r.body.includes('a $x$ b'));
  assert.ok(r.body.includes('let s = $y$;'));
  assert.ok(!r.body.includes('class="katex"'));
});

test('headings get ids and the table of contents lists numbered h2 sections', () => {
  const r = renderDoc('# T\n\n## 1. The data\n\ntext\n\n## 2. The neuron model\n\ntext\n');
  assert.ok(r.body.includes('<h2 id="the-data">'));
  assert.equal(r.toc.length, 2);
  assert.equal(r.toc[0].text, '1. The data');
  assert.equal(r.toc[1].id, 'the-neuron-model');
});

test('citation markers become links to the reference list, and references get ids', () => {
  const r = renderDoc('# T\n\nAs shown [1] and [2, 3].\n\n## References\n\n1. A.\n2. B.\n3. C.\n');
  assert.ok(r.body.includes('href="#ref-1"'));
  assert.ok(r.body.includes('href="#ref-3"'));
  assert.ok(r.body.includes('id="ref-2"'));
});

test('array indices in code are not turned into citation links', () => {
  const r = renderDoc('# T\n\nUse `x[1]` carefully.\n');
  assert.ok(r.body.includes('x[1]'));
  assert.ok(!r.body.includes('#ref-1'));
});

test('invalid LaTeX fails the build with a clear message', () => {
  assert.throws(() => renderDoc(String.raw`# T

$\frac{1}{$
`), /LaTeX error/);
});

test('the title and a leading blockquote (abstract) are extracted', () => {
  const r = renderDoc('# My Title\n\n> Abstract text here.\n\n## 1. A\n\nx\n');
  assert.equal(r.title, 'My Title');
  assert.ok(r.abstract.includes('Abstract text here.'));
  assert.ok(!r.body.includes('Abstract text here.'));
});

test("the abstract's abstract is lifted out above the abstract", () => {
  const r = renderDoc("# T\n\n**The abstract's abstract.** It crawls.\n\n> Longer.\n\n## 1. A\n\nx\n");
  assert.ok(r.tldr.includes('It crawls.'));
  assert.ok(r.abstract.includes('Longer.'));
  assert.ok(!r.body.includes('It crawls.') && !r.body.includes('Longer.'));
  assert.equal(renderDoc('# T\n\n> A.\n\nx\n').tldr, '');
});

test('every figure the write-up names is on disk and described', () => {
  const html = readFileSync(new URL('../about.html', import.meta.url), 'utf8');
  const imgs = [...html.matchAll(/<img [^>]*>/g)].map((m) => m[0]);
  assert.ok(imgs.length > 0);
  for (const i of imgs) {
    assert.ok(existsSync(new URL('../' + i.match(/src="([^"]+)"/)[1], import.meta.url)), i);
    assert.match(i, /alt="[^"]+"/);
    assert.match(i, /width="\d+" height="\d+"/);
  }
});
