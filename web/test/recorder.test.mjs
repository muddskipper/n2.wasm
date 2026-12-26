import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ROWS, rowMembers, activityColor, bendColor, columnsDue, COLS, COL_MS } from '../recorder.js';
import { axialSpeed, describeMotion } from '../layout.js';

const names = JSON.parse(readFileSync(new URL('../../core/data/meta.json', import.meta.url))).names;

test('every recorded row averages real neurons, and motor rows hold the whole class', () => {
  for (const r of ROWS) assert.ok(rowMembers(r, names).length > 0, r.id);
  const n = (id) => rowMembers(ROWS.find((r) => r.id === id), names).length;
  assert.equal(n('DB, VB'), 18);
  assert.equal(n('DA, VA'), 21);
});

test('colours separate quiet from active and dorsal from ventral, and clamp', () => {
  assert.notDeepEqual(activityColor(0), activityColor(1));
  assert.deepEqual(activityColor(5), activityColor(1));
  assert.notDeepEqual(bendColor(5), bendColor(-5));
  assert.deepEqual(bendColor(-100), bendColor(-9));
});

test('the recording advances in simulated time', () => {
  assert.equal(columnsDue(0, COL_MS * 0.9), 0);
  assert.equal(columnsDue(0, COL_MS * 3.5), 3);
  assert.equal(columnsDue(0, 1e9), COLS);
  assert.equal(columnsDue(500, 100), 0);
});

test('axial speed is positive toward the head, and the motion is described in words', () => {
  assert.ok(Math.abs(axialSpeed({ x: 0, y: 0 }, { x: 0.1, y: 0 }, { x: 0.6, y: 0 }, 0.5) - 0.2) < 1e-9);
  assert.ok(axialSpeed({ x: 0, y: 0 }, { x: -0.1, y: 0 }, { x: 0.4, y: 0 }, 0.5) < 0);
  assert.equal(describeMotion(0.15, false), 'Crawling forward');
  assert.equal(describeMotion(-0.15, false), 'Backing up');
  assert.equal(describeMotion(0.001, false), 'Paused in place');
  assert.equal(describeMotion(0.05, true), 'Eating');
});
