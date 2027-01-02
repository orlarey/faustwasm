# Changelog

Release notes start at 0.21.0. Dates come from the version commits. Each version links to its full commit history since the previous release.

## 0.25.1-exp.9 (`@orlarey/faustwasm`)

- The graphs of polyphonic programs are read too, with the same `getGraphs()` and `setGraphHandler()`. A `stream`, for a spectrum, is the sum of the voices, sample by sample; an `image`, for a waveform, is that of the last voice triggered. The graphs of the effect are read as in a monophonic program: the waveform of the mix is that of a `graph` put in `effect`.
- A stream says `lost` at each piece when the graph is smaller than the audio blocks, since values are missing between two pieces.

## 0.25.1-exp.8 (`@orlarey/faustwasm`)

- Faust compiler, commit `fe21d8250`. Conditions that were wrongly taken for constant keep their two branches:
    - a comparison with zero of a value that may be the negative zero: `select2(0.0 - abs(x) >= 0.0, 10, 20)` is 20 when `x` is 0;
    - in a clock region (`ondemand`, `upsampling`, `downsampling`), a comparison of a signal of the region with a signal from outside, when both grow without a bound;
    - a comparison that becomes true after hours only, such as `(1.0 : + ~ _) > 3e9`.

## 0.25.1-exp.7 (`@orlarey/faustwasm`)

- Faust compiler, commit `87b9145cb`, for the programs with loops that go through clock regions (`ondemand`, `upsampling`, `downsampling`, `interleaved`) or tables:
    - regions that read each other in a loop are compiled, in a time that no longer explodes with their number;
    - the content of a table can be computed by a recursion inside a region;
    - signals read only in the past, by a region or by another delay, have their exact values;
    - a loop that an operation bounds (`%`, `&`, `min`, `max`) is no longer refused with "can't compute the min and max values".

## 0.25.1-exp.6 (`@orlarey/faustwasm`)

- Faust compiler, commit `a31bcdd67`: the primitive `graph("label", N, min, max)`, a bargraph that shows N consecutive values of a signal. It has two inputs, `start` and `x`, and gives `x`: a capture starts where `start` is not 0.
- `getGraphs()` gives the graphs of a program, and `setGraphHandler(path, handler, reading)` reads one: captures of N values (`image`), for a waveform, shown while they fill when they last, or the values as they come (`stream`), for a spectrum. A graph that nobody reads costs nothing outside its program. Not in polyphonic nodes, where each voice has its own graphs.

## 0.25.1-exp.5 (`@orlarey/faustwasm`)

- Faust compiler, commit `abbfa1d7c`: the bargraphs, and what only they need, are computed once per block and not at every sample. A program with many meters costs much less (32 meters: 3 ms per second of sound instead of 60, on a Mac M1).
- The handler of `setOutputParamHandler` has a third argument, `range: { min, max }`: the smallest and the largest value the bargraph had at the end of the blocks computed since the last report. A bargraph is reported every 6 blocks: a display that shows how far a value goes no longer misses the 5 others.

## 0.25.1-exp.4 (`@orlarey/faustwasm`)

- Faust compiler of grame-cncm/faust, branch `master-dev-efficiency`, commit `c46fecf75`.
- Several bargraphs of the same name in the same group, on different signals, are gathered in a group of that name, where they are `1`, `2`, `3`... in the order of the inputs they depend on. They had the same path before, and `getParamValue` gave the value of one of them only.

## 0.25.1-exp.3 (`@orlarey/faustwasm`)

- Faust compiler of grame-cncm/faust, branch `master-dev-efficiency`, commit `9cd182496`.
- The bins of `spectral` are computed over the blocks that follow a frame, and not in one block, also when a bin has numbers, integers or smoothers of its own; their code is a loop, so that the modules are smaller (`spectralFreeze`: 66 KB instead of 599).
- A remainder (`%`) by a smoothed or modulated value is no longer refused with `-ftz 1`, in single precision, when its divisor cannot be 0.
- The programs with clock regions (`ondemand`, `interleaved`, `spectral`...) compile with `-nocert` too.

## 0.25.1-exp.2 (`@orlarey/faustwasm`)

- The package holds `assets/standalone/faust-ui` again: without it, the pages and the PWAs that `faust2wasm` writes had no user interface.
- The package is built, tested and published by GitHub Actions.

## 0.25.1-exp.1 (`@orlarey/faustwasm`)

- Faust compiler of orlarey/faust, branch `backends-spectral`, commit `316df1f21`: `ondemand`, `upsampling`, `downsampling`, `interleaved`, `oneof`, `spectral` and `convolve` compile to WebAssembly.
- The responses of the elements of `convolve("label", N, M)` are loaded as the files of `soundfile`.

## Unreleased

- The npm package now includes this changelog.

## [0.25.1](https://github.com/grame-cncm/faustwasm/compare/2e6cb54...8a564fc) (2026-12-13)

- `instantiateFaustModuleFromFile` gets Node's `fs` and `url` through `process.getBuiltinModule`, falling back to an `import()` that bundlers leave alone on Node older than 20.16: a browser build that imports `dist/esm` no longer warns that it externalized them, and needs no plugin to stub them out.

## [0.25.0](https://github.com/grame-cncm/faustwasm/compare/5c181bf...2e6cb54) (2026-12-13)

- Added `instantiateFaustModule(FaustModule, { wasm, data })` to the unbundled package, with `libfaust-wasm/libfaust-wasm.mjs`, the ES module form of `libfaust-wasm.js`: libfaust loads without a `blob:` import and without a bundler plugin. The bundled variants' `instantiateFaustModule` takes `{ wasm, data }` too.
- Added a `workletURL` option to `createNode` (mono and poly), in a new options-object form: the node runs in `dist/worklet/faust-processor.js`, one processor module for every program, added once per context, instead of a processor generated per program and loaded from a `blob:` URL. With both, a page needs no `blob:` in its Content Security Policy.
- Added a `workletURL` option to `createFFTNode`, in a new options-object form: the node runs in a module of the application that imports `dist/worklet/faust-fft-processor.js` and registers it with the application's FFT implementation (`registerFaustFFTProcessor(FFTUtils)`), instead of a module loaded from a `blob:` URL.
- Added an options-object form to `FaustDspGenerator.createFaustNode`, with `workletURL` and `compiler`: with both, the node it picks (mono or polyphonic) runs in the shared module, compiled by the caller's compiler instead of a libfaust imported from a `blob:` URL.

## [0.24.1](https://github.com/grame-cncm/faustwasm/compare/14d68da...5c181bf) (2026-12-12)

- Offline renders end on their last frame: `FaustOfflineProcessor` computes only the frames asked for, so the state and the bargraphs after a render are those of its last frame, and consecutive renders continue each other exactly. `compute` of the mono and polyphonic DSPs takes the number of frames to render, the buffer size by default.
- Fixed "memory access out of bounds" with large buffer sizes, such as 16384 frames.
- `AudioData.audioBuffer` takes `Float64Array` channels, copied unrounded into a `-double` program.
- The soundfile loader and the voice allocator print their diagnostics only when `FaustBaseWebAudioDsp.gDebug` is set.

## [0.24.0](https://github.com/grame-cncm/faustwasm/compare/f9e6865...14d68da) (2026-12-12)

- Updated faust-ui to 1.3.0: a `[color:r g b]` metadata colors a widget, or a group's panel and its widgets, in standalone pages and PWAs.
- `FaustOfflineProcessor.render(inputs, length, { events, onBlock })` lands each event on its exact frame (a parameter write, or a closure such as a `keyOn`), calls `onBlock` after each block, and returns `Float64Array` frames for a `-double` program.
- Fixed voice stealing for polyphonic DSPs with inputs: the incoming note of a stolen voice read the inputs from the start of the block instead of its second half.

## [0.23.3](https://github.com/grame-cncm/faustwasm/compare/3c05931...f9e6865) (2026-12-08)

- Generated standalone pages and PWAs start audio and sensors inside the user's gesture, which iOS requires to grant sound and the motion sensors. The iPhone's silent switch no longer mutes them, they resume after an interruption (a call, Siri, a locked screen), and they suspend audio, sensors and MIDI while hidden.
- The microphone opens only for a DSP with inputs, once, and an opening that failed is tried again on the next gesture.
- Notes held on the computer keyboard or on a MIDI input are released when the page is hidden.
- The service worker of a PWA fails to install when it cannot cache `faust-pwa.js`, instead of taking over a page it cannot start offline.
- The local playback of the remote control is no longer muted by the iPhone's silent switch.

## [0.23.2](https://github.com/grame-cncm/faustwasm/compare/e2cc1a3...3c05931) (2026-11-29)

- MIDI control mappings now drive buttons and checkboxes from 0 to 1.

## [0.23.1](https://github.com/grame-cncm/faustwasm/compare/311ae86...e2cc1a3) (2026-11-29)

- Updated the bundled Faust compiler to 2.95.5.
- Added benchmarks comparing native Faust, direct WebAssembly calls and the FaustWasm processing path.

## [0.23.0](https://github.com/grame-cncm/faustwasm/compare/6acbba1...311ae86) (2026-11-21)

- Updated the bundled Faust compiler to 2.95.0.
- Added remote control over WebRTC with a WebSocket relay fallback. The CLI can generate a host page and remote control PWA with `-remote`. Max/MSP examples show how phones can control patches.
- Fixed an intermittent hang in the Node.js file compilation tools.
- Fixed AudioWorklet parameter reads so `getParamValue` reflects changes made on the audio thread.

## [0.22.0](https://github.com/grame-cncm/faustwasm/compare/12deddd...6acbba1) (2026-11-18)

- Updated the bundled Faust compiler to 2.94.0.
- Added `FaustSvgDiagrams.display` for browsing diagrams and starting the player for steppable diagrams.

## [0.21.1](https://github.com/grame-cncm/faustwasm/compare/2a90815...12deddd) (2026-11-15)

- Fixed PWA service worker registration when the page had already loaded.

## [0.21.0](https://github.com/grame-cncm/faustwasm/compare/4403c77...2a90815) (2026-11-15)

- Made the level at which a released polyphonic voice is freed configurable.
