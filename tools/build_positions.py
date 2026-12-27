"""Where each neuron sits on the drawn worm: web/positions.js.

Input: OpenWorm c302's 302 neuron files (c302/NeuroML2/*.cell.nml, MIT), in a folder given as the first argument.
The published worm is bent, so a cell's raw height says little about back or belly. The nerve fibres show the body's
real outline: the back and belly nerve cords run just under the skin from head to tail. This script finds the middle
line between them, then gives each cell body
  u  distance along that line, 0 at the nose and 1 at the tail tip
  v  distance from it, -1 at the belly skin and 1 at the back skin
Two numbers are assumed: the fibres stop CORD of the way out to the skin, and the tail tip is TIP micrometres past the last fibre.
"""
import json, re, sys
from pathlib import Path
import numpy as np

CORD, NOSE, TIP = 0.86, 2.0, 15.0
ROOT = Path(__file__).resolve().parent.parent
names = json.loads((ROOT / 'core/data/meta.json').read_text())['names']
soma, fibre = [], []
for n in names:
    s = (Path(sys.argv[1]) / f'{n}.cell.nml').read_text() if (Path(sys.argv[1]) / f'{n}.cell.nml').exists() else (Path(sys.argv[1]) / f'{n}.nml').read_text()
    p = [[float(v) for v in m] for m in re.findall(r'<(?:proximal|distal)\s+x="([^"]+)"\s+y="([^"]+)"\s+z="([^"]+)"', s)]
    soma.append(p[0]); fibre += p
soma, fibre = np.array(soma), np.array(fibre)
side, all_pts = soma[:, 1:], fibre[:, 1:]                 # y runs nose to tail, z belly to back

ys = np.arange(all_pts[:, 0].min() - NOSE, all_pts[:, 0].max() + TIP + 1, 1.0)
mid, half = np.interp(ys, [ys[0], ys[-1]], [55, 45]), np.full(len(ys), 30.0)
smooth = lambda a, w: np.convolve(np.pad(a, w, mode='reflect', reflect_type='odd'), np.hanning(2 * w + 1) / np.hanning(2 * w + 1).sum(), 'valid')
def frame(points):
    """Distance along and across the current middle line."""
    d = np.stack([np.gradient(ys), np.gradient(mid)], 1); d /= np.linalg.norm(d, axis=1)[:, None]
    line = np.stack([ys, mid], 1); s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(line, axis=0), axis=1))])
    k = ((points[:, None] - line[None]) ** 2).sum(-1).argmin(1); off = points - line[k]
    return k, s[k] + (off * d[k]).sum(1), -off[:, 0] * d[k, 1] + off[:, 1] * d[k, 0], s
for _ in range(12):                                       # start straight, then settle onto the real bend
    k, _, across, _ = frame(all_pts)
    lo, hi = np.full(len(ys), np.nan), np.full(len(ys), np.nan)
    for i in range(0, len(ys), 4):
        a = across[np.abs(k - i) <= 9]
        if len(a) > 8: lo[i], hi[i] = np.percentile(a, 0.8), np.percentile(a, 99.2)
    ok = ~np.isnan(lo); lo, hi = np.interp(ys, ys[ok], lo[ok]), np.interp(ys, ys[ok], hi[ok])
    mid = smooth(mid + 0.8 * (lo + hi) / 2, 14); half = smooth((hi - lo) / 2, 14)
k, s_at, across, s = frame(side)
u, v = s_at / s[-1], across / (np.maximum(half[k], 4) / CORD)
v = np.clip(v, -0.9, 0.9)
if __name__ == '__main__':
    out = {'u': [round(float(a), 4) for a in u], 'v': [round(float(a), 3) for a in v]}
    (ROOT / 'web/positions.js').write_text('// Built by tools/build_positions.py from OpenWorm c302 (MIT, see vendor/openworm/LICENSE-c302.txt). u: nose 0 to tail 1. v: belly -1 to back 1.\nexport default ' + json.dumps(out, separators=(',', ':')) + ';\n')
    print('length um', round(s[-1]), 'half width um', [round(float(half[int(q * (len(ys) - 1))])) for q in (.02, .05, .1, .2, .4, .6, .8, .9, .97)])
