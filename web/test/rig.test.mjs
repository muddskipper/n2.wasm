import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { tractMembers, tractGlow, NSEG, TRACTS } from '../rig.js';

const meta = JSON.parse(readFileSync(new URL('../../core/data/meta.json', import.meta.url), 'utf8'));

test('every tract has neurons, and body-following tracts cover most of the body', () => {
  const tr = tractMembers(meta);
  assert.equal(tr.length, TRACTS.length);
  for (const t of tr) {
    assert.ok(t.members.length > 0, `${t.id} has no neurons`);
    assert.ok(t.members.every((i) => i >= 0 && i < meta.names.length));
    if (t.bins) {
      assert.equal(t.bins.length, NSEG);
      assert.equal(t.bins.flat().length, t.members.length, `${t.id}: every member sits in a segment`);
    }
  }
  for (const id of ['dorsal', 'ventral']) {
    const t = tr.find((x) => x.id === id);
    const filled = t.bins.filter((b) => b.length).length;
    assert.ok(filled >= 12, `${id} cord spans ${filled} segments`);
  }
});

test('tractGlow follows the neurons in it: silent when quiet, bright when they fire, and always 0..1', () => {
  const tr = tractMembers(meta);
  const quiet = new Float32Array(meta.names.length);
  const loud = new Float32Array(meta.names.length).fill(1);
  for (const t of tr) {
    const q = tractGlow(t, quiet), l = tractGlow(t, loud);
    assert.ok(q.every((v) => v === 0), `${t.id} glows with nothing firing`);
    assert.ok(l.every((v) => v >= 0 && v <= 1.0000001));
    assert.ok(Math.max(...l) > 0.99, `${t.id} never reaches full glow`);
  }
  // firing one command class lights only its own tract
  const g = new Float32Array(meta.names.length);
  meta.names.forEach((_, i) => { if (meta.class[i] === 'AVB') g[i] = 1; });
  const fwd = tractGlow(tr.find((t) => t.id === 'fwd'), g), back = tractGlow(tr.find((t) => t.id === 'back'), g);
  assert.ok(Math.max(...fwd) > 0.2 && Math.max(...back) === 0);
});

test('head steering glow stays in the head segments', () => {
  const t = tractMembers(meta).find((x) => x.id === 'head');
  const g = tractGlow(t, new Float32Array(meta.names.length).fill(1));
  assert.ok(g[0] > 0 && g[3] > 0 && g[10] === 0 && g[NSEG - 1] === 0);
});
