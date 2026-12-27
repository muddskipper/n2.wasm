import test from 'node:test';
import assert from 'node:assert/strict';
import { gape } from '../worm-looks.js';

const BITE = 0.12; // engine.js: the worm eats only while the mouth is open wider than this

test('the mouth opens and shuts once per pump, and stays between shut and wide open', () => {
  const v = Array.from({ length: 1000 }, (_, k) => gape(k / 1000));
  assert.ok(v.every((g) => g >= 0 && g <= 1));
  assert.ok(Math.max(...v) > 0.9, 'opens wide');
  assert.ok(v.filter((g) => g <= BITE).length > 200, 'is shut for part of every pump, when nothing can be eaten');
  let opens = 0; for (let k = 0; k < 1000; k++) if (v[k] <= BITE && v[(k + 1) % 1000] > BITE) opens++;
  assert.equal(opens, 1);
});
