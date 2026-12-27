// The page ships small copies of the wiring. These checks keep them equal to core/data/meta.json.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import D from '../connections.js';
import brain from '../brain.js';
import places from '../positions.js';
import { JOB, TO } from '../wiring.js';

const meta = JSON.parse(readFileSync(new URL('../../core/data/meta.json', import.meta.url), 'utf8'));
const triples = (a) => Array.from({ length: a.length / 3 }, (_, k) => a.slice(3 * k, 3 * k + 3));

test('all 302 neurons keep their names, jobs and order in every copy', () => {
  assert.equal(meta.names.length, 302);
  assert.deepEqual(D.names, meta.names);
  assert.deepEqual(brain.names, meta.names);
  assert.deepEqual(D.cls, meta.class);
  assert.deepEqual(D.job, meta.type);
  assert.equal(JOB, meta.type.join(''));
});

test('the viewer holds every connection between two cells, with its synapse count', () => {
  for (const [mine, source] of [[triples(D.syn), meta.edges], [triples(D.gap), meta.gap]]) {
    const want = source.filter(([a, b]) => a !== b);
    assert.deepEqual(mine.map(([a, b]) => [a, b]), want.map(([a, b]) => [a, b]));
    // a weight of 0.1 is one synapse; averaged weights give halves, shown as the nearest whole number
    mine.forEach(([a, b, n], k) => assert.ok(Math.abs(n - want[k][2] * 10) <= 0.5 + 1e-6 || n === 1, `${meta.names[a]} to ${meta.names[b]}: ${n}`));
  }
  const total = (D.syn.length + D.gap.length) / 3, page = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok(page.includes(total.toLocaleString('en-US')), `the page should state ${total} connections`);
});

test('the 26 calming cells are the ones the simulation makes inhibitory', () => {
  assert.deepEqual(D.calm, meta.sign.flatMap((s, i) => (s < 0 ? [i] : [])));
  assert.equal(D.calm.length, 26);
});

test('the signal lines drawn on the worm are all real connections', () => {
  const real = new Set([...meta.edges, ...meta.gap].flatMap(([a, b]) => [`${a},${b}`, `${b},${a}`]));
  assert.equal(TO.length, 302);
  TO.forEach((list, a) => list.forEach((b) => assert.ok(real.has(`${a},${b}`), `${meta.names[a]} to ${meta.names[b]}`)));
});

test('every local file the page and its modules ask for exists', () => {
  const at = (f) => new URL(`../${f}`, import.meta.url), read = (f) => readFileSync(at(f), 'utf8');
  const built = /^(celegan_|https?:|#|data:|\.\.\/$)/;
  for (const m of read('index.html').matchAll(/(?:href|src)="([^"]+)"/g)) if (!built.test(m[1])) assert.ok(existsSync(at(m[1])), m[1]);
  for (const f of ['app.js', 'engine.js', 'viewer.js', 'mini.js', 'worm-looks.js', 'worker.js'])
    for (const m of read(f).matchAll(/(?:from |new URL\()'\.\/([^']+)'/g)) assert.ok(existsSync(at(m[1])), `${f} asks for ${m[1]}`);
});

test('every neuron is drawn where anatomy puts it', () => {
  const at = (n) => { const i = meta.names.indexOf(n); return { u: places.u[i], v: places.v[i] }; };
  assert.equal(places.u.length, 302); assert.equal(places.v.length, 302);
  for (const n of meta.names) {
    const { u, v } = at(n);
    assert.ok(u > 0.02 && u < 0.98 && Math.abs(v) < 0.9, `${n} is inside the body`);
    if (/^(DA|DB|DD|VA|VB|VD|AS|VC)\d+$/.test(n)) assert.ok(v < -0.6, `${n} belongs in the belly cord: ${v}`);
    if (/^(I[1-6]|M[1-5]|MI|MC|NSM)[LR]?$/.test(n)) assert.ok(u < 0.145 && Math.abs(v) < 0.65, `${n} belongs in the throat: ${u}, ${v}`);
  }
  for (const n of ['RMED', 'ALA', 'RID']) assert.ok(at(n).v > 0.3, `${n} belongs toward the back`);
  assert.ok(at('RMEV').v < -0.4, 'RMEV belongs toward the belly');
  assert.ok(at('AVAL').u < 0.16 && at('HSNL').u > 0.4 && at('HSNL').u < 0.6 && at('PLML').u > 0.88, 'brain in the head, HSN in the middle, PLM in the tail');
});
