import test from 'node:test';
import assert from 'node:assert/strict';
import { pickWasmUrl, detectSimd } from '../loader.js';

test('picks the build matching SIMD support', () => {
  assert.ok(pickWasmUrl(true).endsWith('celegan_simd.wasm'));
  assert.ok(pickWasmUrl(false).endsWith('celegan_scalar.wasm'));
});

test('scalar flag forces the scalar build even when SIMD works', () => {
  assert.ok(pickWasmUrl(true, '?scalar=1').endsWith('celegan_scalar.wasm'));
  assert.ok(pickWasmUrl(true, '?foo=1').endsWith('celegan_simd.wasm'));
});

test('detectSimd returns a boolean and never throws', () => {
  assert.equal(typeof detectSimd(), 'boolean');
  const real = WebAssembly.validate;
  WebAssembly.validate = () => { throw new Error('boom'); };
  try { assert.equal(detectSimd(), false); } finally { WebAssembly.validate = real; }
});
