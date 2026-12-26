// Live recording under the plate: cell-type activity and the body-bend kymograph, both scrolling in simulated time.
export const COLS = 240;
export const COL_MS = 1000 / 12; // 240 columns = 20 s

/** Rows of the recording: cell types, what they are for, and which neurons are averaged. */
export const ROWS = [
  { id: 'ASEL', does: 'food rising', classes: ['ASEL'] },
  { id: 'AWA', does: 'food rising', classes: ['AWAL', 'AWAR'] },
  { id: 'AWC', does: 'food falling', classes: ['AWCL', 'AWCR'] },
  { id: 'ALM, AVM', does: 'head touch', classes: ['ALML', 'ALMR', 'AVM'] },
  { id: 'PLM', does: 'tail touch', classes: ['PLML', 'PLMR'] },
  { id: 'AVB', does: 'go forward', classes: ['AVBL', 'AVBR'] },
  { id: 'AVA', does: 'back up', classes: ['AVAL', 'AVAR'] },
  { id: 'DB, VB', does: 'forward motor', prefix: /^[DV]B\d+$/ },
  { id: 'DA, VA', does: 'backward motor', prefix: /^[DV]A\d+$/ },
];

export function rowMembers(row, names) {
  return names.map((n, i) => ((row.prefix ? row.prefix.test(n) : row.classes.includes(n)) ? i : -1)).filter((i) => i >= 0);
}

const mix = (a, b, t) => a.map((x, i) => Math.round(x + (b[i] - x) * t));
const QUIET = [214, 222, 226], ACTIVE = [16, 58, 84];
const DORSAL = [27, 95, 134], FLAT = [240, 243, 244], VENTRAL = [186, 84, 30];
export const activityColor = (a) => mix(QUIET, ACTIVE, Math.min(1, Math.max(0, a)));
export const bendColor = (c, max = 9) => {
  const t = Math.min(1, Math.max(-1, c / max));
  return t >= 0 ? mix(FLAT, DORSAL, t) : mix(FLAT, VENTRAL, -t);
};

/** How many new columns the recording needs for `simMs`, given the time of the last one (a big jump clears it). */
export const columnsDue = (lastMs, simMs) => Math.min(COLS, Math.max(0, Math.floor((simMs - lastMs) / COL_MS)));

export class Recorder {
  constructor(actCanvas, bendCanvas, names) {
    this.members = ROWS.map((r) => rowMembers(r, names));
    this.act = this.#ctx(actCanvas, ROWS.length);
    this.bend = this.#ctx(bendCanvas, 24);
    this.last = 0;
  }

  #ctx(canvas, rows) {
    canvas.width = COLS;
    canvas.height = rows;
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.fillStyle = `rgb(${FLAT})`;
    ctx.fillRect(0, 0, COLS, rows);
    return ctx;
  }

  #push(ctx, n, rows, color) {
    ctx.drawImage(ctx.canvas, n, 0, COLS - n, rows, 0, 0, COLS - n, rows);
    for (let r = 0; r < rows; r++) {
      ctx.fillStyle = `rgb(${color(r)})`;
      ctx.fillRect(COLS - n, r, n, 1);
    }
  }

  /** f: a simulation frame with `act` (302 activations, 0..1) and `curv` (24 bends, head first). */
  update(f) {
    const n = columnsDue(this.last, f.simMs);
    if (!n) return;
    this.last = f.simMs - ((f.simMs - this.last) % COL_MS);
    this.#push(this.act, n, ROWS.length, (r) => activityColor(this.members[r].reduce((s, i) => s + f.act[i], 0) / this.members[r].length));
    this.#push(this.bend, n, 24, (r) => bendColor(f.curv[r]));
  }
}
