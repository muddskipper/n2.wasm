"""Turn a zipped WCON recording into the `t,x1..xn,y1..yn` lines that tools/worm_measure.mjs reads (micrometres, head first).
Usage: python -I tools/wcon_to_csv.py recording.wcon.zip out.csv"""
import json, sys, zipfile

z = zipfile.ZipFile(sys.argv[1])
names = [n for n in z.namelist() if n.endswith(".wcon")]
doc = json.loads(z.read(names[0]))
worms = doc["data"] if isinstance(doc["data"], list) else [doc["data"]]
assert len(names) == 1 and len({w["id"] for w in worms}) == 1, "expected one worm"
frames = []
for w in worms:
    head = w.get("head", "L")
    assert head in ("L", "R"), f"unknown head end: {head}"
    for t, x, y in zip(w["t"], w["x"], w["y"]):
        frames.append((t, x[::-1] if head == "R" else x, y[::-1] if head == "R" else y))
frames.sort(key=lambda f: f[0])
num = lambda v: "" if v is None else f"{v:.2f}"
with open(sys.argv[2], "w") as o:
    o.write(f"# {doc['metadata'].get('timestamp')} {doc['metadata'].get('food')}\n")
    for t, x, y in frames:
        o.write(",".join([f"{t:.3f}", *map(num, x), *map(num, y)]) + "\n")
