// Main-thread client for the simulation worker.
export class Sim {
  constructor(workerUrl = 'worker.js') {
    this.worker = new Worker(workerUrl, { type: 'module' });
    this.latest = null;
    this.inflight = false;
    this.ready = false;
    this.simd = false;
    this.error = null;
    this.onframe = null;
    this._waiters = new Map();
    this.worker.onmessage = (e) => this.#handle(e.data);
    this.worker.onerror = (e) => (this.error = e.message || 'worker error');
  }

  #handle(m) {
    if (m.type === 'frame') {
      this.latest = m;
      this.inflight = false;
      this.onframe?.(m);
    } else if (m.type === 'ready') {
      this.ready = true;
      this.simd = m.simd;
      this.wasmUrl = m.url;
    } else if (m.type === 'error') {
      this.error = m.message;
      this.inflight = false;
    } else {
      this._waiters.get(m.type)?.(m);
      this._waiters.delete(m.type);
    }
  }

  start(seed = 1) {
    const base = new URL('./', location.href).href;
    this.worker.postMessage({ type: 'init', base, seed, search: location.search });
  }

  /** Ask for one frame unless the previous one is still being computed. */
  tick(wallMs, timescale) {
    if (!this.ready || this.inflight) return false;
    this.inflight = true;
    this.worker.postMessage({ type: 'tick', wallMs, timescale });
    return true;
  }

  send(msg) {
    this.worker.postMessage(msg);
  }

  request(msg, replyType) {
    return new Promise((resolve) => {
      this._waiters.set(replyType, resolve);
      this.worker.postMessage(msg);
    });
  }
}
