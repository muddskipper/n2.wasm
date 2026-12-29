#!/usr/bin/env python
"""Build core/data/connectome.bin and core/data/meta.json from the raw CSVs.

Usage: python -I tools/build_connectome.py <raw_dir> <out_dir>

Inputs in <raw_dir> (untrusted data, never executed):
  herm_full_edgelist.csv   Cook et al. 2019 hermaphrodite edges (Source,Target,Weight,Type)
  names302.txt             the 302 neuron names (unpadded, e.g. DA1)
  neuroml/<NAME>.cell.nml  soma coordinates (for the map layout x axis)

Weights: synapse counts divided by WEIGHT_NORM (documented constant, stored
normalized in the binary so the simulator needs no further scaling).
Chemical CSR rows are POSTsynaptic neurons, columns are presynaptic.
Gap junctions are symmetrised (mean of the available directions).
NMJ: chemical edges onto body-wall muscles dBWM/vBWM L/R 1..24 are folded to
muscle index = segment*2 + (0 dorsal | 1 ventral), segment = number-1
(segment 0 is the head), left and right summed.

Binary layout (little endian):
  magic b"CEL1" | u32 n | n x (u8 len, bytes name)
  chem CSR | gap CSR | n x i8 sign | u32 nmj_count | nmj x (u16 neuron, u16 muscle, f32 w)
  CSR = u32 nnz | (n+1) x u32 row_ptr | nnz x u32 col | nnz x f32 w
"""
import csv
import json
import math
import os
import random
import re
import struct
import sys
from collections import defaultdict

WEIGHT_NORM = 10.0
N_SEG = 24

# Neurons treated as inhibitory (GABAergic). Everything else is excitatory:
# a documented simplification (glutamate and peptide signaling are mixed in
# reality). Sources: McIntire et al. 1993; Gendrel et al. 2016.
GABA = (
    [f"DD{i}" for i in range(1, 7)]
    + [f"VD{i}" for i in range(1, 14)]
    + ["RMEL", "RMER", "RMED", "RMEV", "AVL", "DVB", "RIS"]
)


def norm(name: str) -> str:
    name = name.strip()
    return re.sub(r"^(AS|DA|DB|DD|VA|VB|VC|VD)0(\d)$", r"\1\2", name)


def write_csr(out, n, rows):
    """rows: list (len n) of dict col->weight."""
    row_ptr, cols, ws = [0], [], []
    for r in rows:
        for c in sorted(r):
            cols.append(c)
            ws.append(r[c])
        row_ptr.append(len(cols))
    out.append(struct.pack("<I", len(cols)))
    out.append(struct.pack(f"<{n + 1}I", *row_ptr))
    out.append(struct.pack(f"<{len(cols)}I", *cols))
    out.append(struct.pack(f"<{len(ws)}f", *ws))


def soma_ap(raw, names):
    ys = []
    for n in names:
        txt = open(os.path.join(raw, "neuroml", f"{n}.cell.nml"), encoding="utf-8").read()
        m = re.search(r'<proximal x="([-\d.]+)" y="([-\d.]+)" z="([-\d.]+)"', txt)
        ys.append(float(m.group(2)))
    lo, hi = min(ys), max(ys)
    return [(y - lo) / (hi - lo) for y in ys]  # 0 = head, 1 = tail


def soma_xyz(raw, names):
    """NeuroML soma coordinates, centered and scaled so the largest extent spans [-1, 1]."""
    pts = []
    for n in names:
        txt = open(os.path.join(raw, "neuroml", f"{n}.cell.nml"), encoding="utf-8").read()
        m = re.search(r'<proximal x="([-\d.]+)" y="([-\d.]+)" z="([-\d.]+)"', txt)
        pts.append([float(m.group(1)), float(m.group(2)), float(m.group(3))])
    centre = [(min(p[k] for p in pts) + max(p[k] for p in pts)) / 2 for k in range(3)]
    half = max(max(abs(p[k] - centre[k]) for p in pts) for k in range(3))
    return [[round((p[k] - centre[k]) / half, 4) for k in range(3)] for p in pts]


SENSORY = ("ADE ADF ADL AFD AQR ASE ASG ASH ASI ASJ ASK AUA AWA AWB AWC BAG CEP FLP IL2 OLL OLQ PDE PHA PHB PHC "
           "PLM PQR PVD URX URY ALM AVM PVM SDQ ALN PLN IL1 URA").split()


def neuron_type(nm):
    """0 sensory, 1 interneuron (incl. head motor/steering), 2 body motor neuron."""
    if re.match(r"^(AS|DA|DB|DD|VA|VB|VC|VD)\d+$", nm):
        return 2
    if any(nm.startswith(p) for p in SENSORY):
        return 0
    return 1


def relax_y(n, x, edges, seed=1, iters=250):
    rnd = random.Random(seed)
    y = [rnd.random() for _ in range(n)]
    adj = defaultdict(float)
    for a, b, w in edges:
        if a != b:
            adj[(min(a, b), max(a, b))] += math.log1p(w)
    pairs = list(adj.items())
    for it in range(iters):
        step = 0.05 * (1 - it / iters) + 0.002
        fy = [0.0] * n
        for (a, b), w in pairs:
            dy = y[b] - y[a]
            f = 0.02 * w * dy
            fy[a] += f
            fy[b] -= f
        for i in range(n):
            xi, yi = x[i], y[i]
            for j in range(i + 1, n):
                dx, dy = x[j] - xi, y[j] - yi
                d2 = dx * dx + dy * dy + 1e-3
                f = 0.00002 / d2
                fy[i] -= f * dy
                fy[j] += f * dy
            fy[i] += 0.01 * (0.5 - yi)  # centering
        for i in range(n):
            y[i] += max(-step, min(step, fy[i]))
    lo, hi = min(y), max(y)
    return [(v - lo) / (hi - lo) for v in y]


def main(raw, out_dir):
    names = [l.strip() for l in open(os.path.join(raw, "names302.txt")) if l.strip()]
    assert len(names) == 302 and len(set(names)) == 302
    idx = {n: i for i, n in enumerate(names)}
    n = len(names)

    chem = [defaultdict(float) for _ in range(n)]
    gap_dir = defaultdict(list)
    nmj = defaultdict(float)
    musc = re.compile(r"^([dv])BWM([LR])(\d+)$")
    with open(os.path.join(raw, "herm_full_edgelist.csv"), encoding="utf-8") as f:
        rd = csv.reader(f)
        next(rd)
        for row in rd:
            if not row:
                continue
            s, t, w, typ = norm(row[0]), norm(row[1]), float(row[2]), row[3].strip()
            if s not in idx:
                continue
            if t in idx:
                if typ == "chemical":
                    chem[idx[t]][idx[s]] += w / WEIGHT_NORM
                elif typ == "electrical" and s != t:
                    gap_dir[(idx[s], idx[t])].append(w)
            elif typ == "chemical":
                m = musc.match(t)
                if m:
                    seg = int(m.group(3)) - 1
                    assert 0 <= seg < N_SEG, t
                    side = 0 if m.group(1) == "d" else 1
                    nmj[(idx[s], seg * 2 + side)] += w / WEIGHT_NORM

    gap = [dict() for _ in range(n)]
    pairs = {(min(a, b), max(a, b)) for a, b in gap_dir}
    for a, b in pairs:
        ws = gap_dir.get((a, b), []) + gap_dir.get((b, a), [])
        w = sum(ws) / len(ws) / WEIGHT_NORM
        gap[a][b] = w
        gap[b][a] = w

    sign = [1] * n
    for g in GABA:
        assert g in idx, g
        sign[idx[g]] = -1

    parts = [b"CEL1", struct.pack("<I", n)]
    for nm in names:
        b = nm.encode()
        parts.append(struct.pack("<B", len(b)) + b)
    write_csr(parts, n, chem)
    write_csr(parts, n, gap)
    parts.append(struct.pack(f"<{n}b", *sign))
    nmj_list = sorted((k[0], k[1], w) for k, w in nmj.items())
    parts.append(struct.pack("<I", len(nmj_list)))
    for ne, mu, w in nmj_list:
        parts.append(struct.pack("<HHf", ne, mu, w))

    os.makedirs(out_dir, exist_ok=True)
    with open(os.path.join(out_dir, "connectome.bin"), "wb") as f:
        f.write(b"".join(parts))

    # meta.json: names, class, sign, chemical edges, 2D layout
    def cls(nm):
        base = re.sub(r"\d+$", "", nm)
        if base and base[-1] in "LR" and base[:-1] + ("R" if base[-1] == "L" else "L") + nm[len(base):] in idx:
            base = base[:-1]
        return base

    edges = [[pre, post, round(w, 4)] for post in range(n) for pre, w in sorted(chem[post].items())]
    x = soma_ap(raw, names)
    all_edges = [(a, b, w) for a, b, w in edges] + [(a, b, w) for a in range(n) for b, w in gap[a].items() if a < b]
    y = relax_y(n, x, all_edges)
    meta = {
        "names": names,
        "class": [cls(nm) for nm in names],
        "sign": sign,
        "edges": edges,
        "layout": [[round(x[i], 4), round(y[i], 4)] for i in range(n)],
        "pos3": soma_xyz(raw, names),
        "type": [neuron_type(nm) for nm in names],
        "gap": [[a, b, round(w, 4)] for a in range(n) for b, w in sorted(gap[a].items()) if a < b],
        "weight_norm": WEIGHT_NORM,
    }
    with open(os.path.join(out_dir, "meta.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, separators=(",", ":"))
    print(
        f"neurons={n} chem_edges={sum(len(r) for r in chem)} gap_entries={sum(len(r) for r in gap)} "
        f"nmj_edges={len(nmj_list)} bytes={os.path.getsize(os.path.join(out_dir, 'connectome.bin'))}"
    )


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
