# Building, testing and what is where

## Build and run

You need Rust with the `wasm32-unknown-unknown` target, Node 22 or later, PowerShell, and Python for the small local server.

    npm install
    powershell -File scripts/build.ps1     # builds the site into dist/
    powershell -File scripts/serve.ps1     # then open http://127.0.0.1:8080

`dist/` is plain static files, so any web server can host it.

Add `?deciding=0` to the page's address to turn off the scripted pauses and turns, and `?smooth=0` for the earlier crawl. `docs/how-it-works.md` lists every hand-set part.

## Test

    cargo test -p celegan_core --release                   # physics, behavior, metrics
    cargo test -p celegan_core --release --features page   # the same tests on the worm the page shows
    node --test web/test/*.test.mjs                        # build first
    cargo run -p bench --release --features page -- literature   # the 14 published experiments

Expect some failures. They are known and left as they are:

- Core tests: 49 pass, 1 fails (`stimulating_a_neuron_fires_it`).
- Core tests on the page's worm: 46 pass, 4 fail (that one, two food-sensing tests and `larger_steps_keep_the_gait`).
- Page tests: 52 pass, 2 fail (the crawl check on seeds 1 and 2, once for each build).
- Published experiments: 6 of 14 pass, see below.

### The 14 published experiments

It passes **6 of 14** published neuron experiments. Five pass only because the worm never backs up, and the sixth passes through a hand-set pause-and-turn layer, not the wiring (5 of 14 with that layer off). It never backs up, not even when its head is touched.

## Folder map

| Folder | What is in it |
|---|---|
| `core/` | The simulation: neurons, wiring, muscles, body, plate, behavior. `core/data/` has the wiring and the tuned settings |
| `wasm/` | The layer that exposes the core to the browser |
| `web/` | The page: the live worm (`engine.js`, `worm-looks.js`), the neuron viewer (`viewer.js`), tests. `web/about.html` is generated from `docs/how-it-works.md`, and its figures are in `web/figures/` |
| `bench/` | Command-line experiments, including the 14 published ones |
| `tools/` | Scripts that build the wiring file and the viewer's copy of it (`build_connections.py`), place the neurons on the body (`build_positions.py`), fetch the recordings and measure worms. `tools/raw/SOURCES.md` lists data sources |
| `docs/` | The technical write-up and speed notes |
| `scripts/` | Build and local server |

## What is not included

- **The simple worm with no neurons** that the page and write-up compare this one with.
- **Raw downloads and worm recordings.** `tools/raw/SOURCES.md` has the links and checksums. You do not need them to build or run the page. Some figures are drawn from the recordings.
- **`core/data/eigenworms.txt`**, a table of real worm shapes (Stephens et al. 2008), because we found no terms for reusing it. The page does not use it. The code that does (`core/src/posture.rs`, and the bench commands `posture`, `score` and `tune`) is off unless you add the file and `--features posture`.
