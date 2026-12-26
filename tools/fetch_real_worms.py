"""Download the 17 real worm recordings (tracked midlines only) into data/real-worms/, one at a time.

Wild-type N2 adults, Schafer lab, from the Open Worm Movement Database on Zenodo, CC BY 4.0.
Javer et al. 2018 (PMC6284784); Yemini et al. 2013 (doi:10.1038/nmeth.2560). See tools/raw/SOURCES.md.
The "held" ones are for one final comparison only: they stay zipped until then.
Usage: python -I tools/fetch_real_worms.py
"""
import hashlib, json, os, re, urllib.request

SETS = {
    "on_fit": [1023623, 1025188, 1006494, 1030371, 1006562, 1007295, 1023415, 1027934],
    "on_held": [1022696, 1031222, 1028417, 1031256],
    "off_fit": [1033115, 1033297, 1033285],
    "off_held": [1033289, 1033189],
}
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "real-worms")

def get(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "python"}), timeout=120)

rows = []
for name, ids in SETS.items():
    os.makedirs(os.path.join(ROOT, name), exist_ok=True)
    for i in ids:
        rec = json.load(get(f"https://zenodo.org/api/records/{i}"))
        files = [f for f in rec["files"] if f["key"].endswith(".wcon.zip")]
        assert len(files) == 1, (i, [f["key"] for f in rec["files"]])
        f, lic = files[0], rec["metadata"]["license"]["id"]
        assert lic == "cc-by-4.0", (i, lic)
        path = os.path.join(ROOT, name, f"{i}.wcon.zip")
        if not os.path.exists(path):
            with get(f["links"]["self"]) as r, open(path + ".part", "wb") as o:
                while chunk := r.read(1 << 20):
                    o.write(chunk)
            os.replace(path + ".part", path)
        data = open(path, "rb").read()
        assert "md5:" + hashlib.md5(data).hexdigest() == f["checksum"], f"checksum mismatch: {i}"
        rows.append((name, i, f["key"], len(data), hashlib.sha256(data).hexdigest(), lic))
        print(name, i, len(data), "ok", flush=True)
with open(os.path.join(ROOT, "manifest.tsv"), "w", encoding="utf-8") as o:
    o.writelines("\t".join(map(str, r)) + "\n" for r in rows)
print("total MB", sum(r[3] for r in rows) / 1e6)
