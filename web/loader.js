// Pure module (no self/onmessage) so Node can import it. Chooses the wasm build.

// Smallest module that uses a SIMD instruction: validates only if SIMD128 is supported.
const SIMD_PROBE = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11,
]);

export function detectSimd() {
  try {
    return WebAssembly.validate(SIMD_PROBE) === true;
  } catch {
    return false;
  }
}

/** `search` is the page's query string; `?scalar=1` forces the scalar build. */
export function pickWasmUrl(simdOk, search = typeof location !== 'undefined' ? location.search : '') {
  const forceScalar = new URLSearchParams(search).get('scalar') === '1';
  return simdOk && !forceScalar ? 'celegan_simd.wasm' : 'celegan_scalar.wasm';
}
