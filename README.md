# C. elegans connectome, running live in the browser

A simulation of the 302-neuron nervous system of the worm *C. elegans*, wired from Cook et al. 2019, driving a crawling worm on a 2D plate. The core is Rust compiled to WebAssembly and run in a Web Worker. The page draws the worm with WebGL2 and has a full-screen neuron viewer where you can click any neuron to fire or silence it. It runs live at [henryo.net/worm](https://henryo.net/worm/).

## Did AI make this?

Yes, with me. I make a lot of things myself, and I understand what's happening in the rest pretty well. Built with Claude Code.

## Score

It passes **6 of 14** published neuron experiments. Five pass only because the worm never backs up, and the sixth passes through a hand-set pause-and-turn layer, not the wiring (5 of 14 with that layer off). It never backs up, not even when its head is touched.

## What is simulated and what is hand-set

| Simulated | Set by hand, or fitted |
|---|---|
| 302 neurons with the published wiring (chemical synapses and gap junctions) | The head swing |
| Muscles and a 2D body moved by them | Steering to food and to a preferred temperature, and slowing on food |
| Food and temperature on the plate, as the worm senses them | What it does next: running, lingering, looking around, turning |
| | The crawl, tuned to 11 recordings of real worms (mostly on food) and compared once with 6 that were held back |

`docs/how-it-works.md`, Sections 5.2 to 5.4, lists every hand-set part. Add `?deciding=0` to the page's address to turn off the pauses and turns, and `?smooth=0` for the earlier crawl.

## Build and run

You need Rust with the `wasm32-unknown-unknown` target, Node 22 or later, PowerShell, and Python for the small local server.

    npm install
    powershell -File scripts/build.ps1     # builds the site into dist/
    powershell -File scripts/serve.ps1     # then open http://127.0.0.1:8080

`dist/` is plain static files, so any web server can host it.

## Test

    cargo test -p celegan_core --release                   # physics, behaviour, metrics
    cargo test -p celegan_core --release --features page   # the same tests on the worm the page shows
    node --test web/test/*.test.mjs                        # build first
    cargo run -p bench --release --features page -- literature   # the 14 published experiments

Expect some failures. They are known and left as they are:

- Core tests: 49 pass, 1 fails (`stimulating_a_neuron_fires_it`).
- Core tests on the page's worm: 46 pass, 4 fail (that one, two food-sensing tests and `larger_steps_keep_the_gait`).
- Page tests: 52 pass, 2 fail (the crawl check on seeds 1 and 2, once for each build).
- Published experiments: 6 of 14 pass, with the caveat under Score.

## Folder map

| Folder | What is in it |
|---|---|
| `core/` | The simulation: neurons, wiring, muscles, body, plate, behaviour. `core/data/` has the wiring and the tuned settings |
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

## Data sources

- **Wiring:** Cook et al., "Whole-animal connectomes of both *Caenorhabditis elegans* sexes", *Nature* 571, 63-71 (2019), from OpenWorm's ConnectomeToolbox (MIT).
- **Neuron positions:** OpenWorm's c302 (MIT). Both licence texts are in `web/vendor/openworm/`.
- **Worm recordings used for the fit:** Open Worm Movement Database, Schafer lab (CC BY 4.0, PMC6284784); Yemini et al., doi:10.1038/nmeth.2560.
- **Maths on the write-up page:** KaTeX (MIT, `web/vendor/katex/LICENSE`).

## Licence

The project's own code is under the MIT licence (`LICENSE`). That licence does not cover the third-party parts, which keep their own licences and credits:

- **OpenWorm** files (the wiring file and neuron positions): MIT, texts in `web/vendor/openworm/`. That is OpenWorm's licence for its repositories, not a statement by the authors of the wiring data. For the wiring data, credit Cook et al., *Nature* 571, 63-71 (2019).
- **KaTeX:** MIT, `web/vendor/katex/LICENSE`.
- **Worm recordings** (the files are not included, but `kymo-real.png`, `speed.png` and Figure 1 of the write-up are drawn from them, resampled and scaled): CC BY 4.0, Open Worm Movement Database, Schafer lab; Yemini et al., doi:10.1038/nmeth.2560.
