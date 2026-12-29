# This worm has a brain

All 302 neurons of the worm *C. elegans*, wired from a published map of the real animal, driving a crawling body live in your browser. Written in Rust, compiled to WebAssembly.

**[See it run](https://henryo.net/worm/)** or **[read how it works](https://henryo.net/worm/about)**, including everything set by hand.

## Did AI make this?

Yes, with me. I make a lot of things myself, and I understand what's happening in the rest pretty well. Built with Claude Code.

## Run it

You need Rust with the `wasm32-unknown-unknown` target, Node 22 or later, PowerShell and Python.

    npm install
    powershell -File scripts/build.ps1
    powershell -File scripts/serve.ps1     # then open http://127.0.0.1:8080

Tests and a map of the code are in [docs/development.md](docs/development.md).

## Credits

Wiring from Cook et al. 2019 and neuron positions, both through OpenWorm (MIT). Crawl tuned to recordings from the Open Worm Movement Database, Schafer lab (CC BY 4.0). My code is under the [MIT license](LICENSE). The rest keeps its own terms, listed in [docs/credits.md](docs/credits.md).
