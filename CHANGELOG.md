# Changelog

All notable changes to ffmpeg-zeo are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
While the project is below 1.0, minor releases may include breaking API changes.

## [Unreleased]

### Added

- `measuredGain` option `compareStudioChain` (with `STUDIO_CHAIN` and `planStudioGain`): for the studio migration only, applies a studio's current chain (one gain to -14 LUFS written with two decimals, limited to +/-30 dB, then `alimiter` at limit 0.7943, attack 3, release 60, level off) instead of the constant mode, re-measures and reports it (mode `studioChain`) without holding it to the constant mode's windows. Not a default and not a normaliser.
- `concatSegments` and `concatList`: the concat **demuxer** (`-f concat [-safe n] -i list -c copy`), which keeps every stream and re-encodes nothing, with a list writer that quotes paths as ffmpeg expects. The Python-named `concatDemuxer` is unchanged: it builds the concat *filter* (re-encoded, video only), as the reference did. Recipe options outside the Python reference, off by default so the default argv still matches it: `clip` `avoidNegativeTs`; `transcodeH264` `pixFmt`, `audioBitrate`, `faststart`.
- Output parsers, pure functions over text: `parseFramemd5` (`-f framemd5` lines), `parseVolumedetect` (the `volumedetect` summary and histogram; `-inf` for silence) and `parseMetadataPrint` (`metadata` / `ametadata` `mode=print` output, for `signalstats`, `astats` or `aspectralstats` keys). They replace hand-written regexes at studio call sites.
- Phase 6 (in progress): `dt-ffmpeg` CLI core (`compile`, `run`, `probe`, `recipe`, `catalog recipes|filters|codecs`, `filter-help`, `doctor`, `version`; JSON output; `run` and `recipe` refuse filenames ffmpeg would read as an option or protocol), the filter and codec catalog (`listFilters`, `listCodecs`, `filterHelp`; differences from Python: two- or three-character filter flags are accepted (Python listed no filter at all on ffmpeg 8.1.2), data and attachment codecs are listed, legend lines are not read as entries), and the ten MCP tools as plain definitions (`MCP_TOOLS`). `run`, `probe`, `loudnessBoost` and the catalog now find ffmpeg and ffprobe through `resolveBinary` (variable, then `PATH`); a missing executable still fails with `BinaryNotFoundError` at the point of use. `dt-ffmpeg-mcp`: a stdio MCP server with no SDK dependency (newline-delimited JSON-RPC: `initialize`, `ping`, `tools/list`, `tools/call`) serving those ten tools; this differs from the Python server, which needed the optional `mcp` package.
- Phase 4: recipes. The nine Python recipes (`convert`, `thumbnail`, `transcodeH264`, `extractAudio`, `extractCover`, `scale`, `clip`, `burnSubtitles`, `concatDemuxer`) with `listRecipes` and `runRecipe`, rebuilt against the golden argv. Loudness: `loudnorm`, `measureLoudness`, `loudnessBoost` (two-pass, checks the result and writes a report; the original is never changed) and `measuredGain` (one constant `volume` gain to a target, with a true-peak ceiling and a loudness floor; no limiter or dynamic processing). Studio recipes with snapshot argv, not Python parity: `framemd5`, `pcmPipeOut`, `ambientBed`, `mixOneShots`, `duckedMix`. Integration tests run against ffmpeg 8.1.2 on the gate host.
- Phase 3: `resolveBinaries`, `cacheDir` and `doctor`. Order for each of ffmpeg and ffprobe: `FFMPEG_BINARY` / `FFPROBE_BINARY`, then `PATH`, then `<cache>/dt-ffmpeg` (`XDG_CACHE_HOME`, `%LOCALAPPDATA%` or `~/.cache`). `doctor()` returns the Python keys (`ok`, `ffmpeg`, `ffprobe`, `source`, `license`, or `ok: false` with `error`). Differences from Python: nothing is ever downloaded (the Python `doctor --download` fetched an unpinned `latest` archive without a checksum); both executables must be found (Python substituted ffmpeg for a missing ffprobe); an executable bit is required on POSIX; `license` is always `null`. `run` and `probe` still read `FFMPEG_BINARY` / `FFPROBE_BINARY` directly; moving them onto `resolveBinaries` comes with the CLI.
- `assertLocalPath` and `assertLocalFilenames`: an opt-in check that refuses filenames ffmpeg would read as an option or a protocol, for graphs built from untrusted data. `compile` and `run` are unchanged. It examines filenames only, not global arguments, options, filters or formats that open further files.
- Phase 2: `dt-ffmpeg/run` (`run`, `runStreaming` with stdin/stdout pipes, live progress, timeout, `AbortSignal`) and `dt-ffmpeg/probe` (typed ffprobe). Differences from Python: stderr is always captured (the last 16 MiB by default) and never written to the caller's terminal; stdin is closed unless input is given, so ffmpeg cannot prompt; progress arrives while ffmpeg runs (on file descriptor 3) instead of after it exits; probe results are not cached; stdout held in memory is limited (256 MiB by default, `stdoutLimit`). Binaries come from `FFMPEG_BINARY` / `FFPROBE_BINARY`, then `PATH` (full resolution and `doctor` are phase 3).
- Phase 1: graph IR with zod schemas, fluent builder, `compile`/`getArgs` and filtergraph escaping, with argv parity against the goldens exported from the Python reference (compile and escape cases; the recipe graphs compile to the same argv too, the recipe functions themselves come in phase 4).

### Intentional differences from the Python reference

- Combining streams merges every stream's settings, also when they share nodes: each `globalArgs()` call is written once, and the later stream's overwrite policy wins. (Python dropped or repeated them depending on whether the node was already present.)
- The fluent API names things explicitly: `pad()` selects a filter output pad and `select()` an input stream selector (Python overloaded indexing). `overwrite()` and `globalArgs()` return a new stream instead of changing the shared graph.
- Combining two separately built chains of the same shape keeps both. Python treated structurally identical nodes from different graphs as one, silently dropping a branch.
- Compile errors are `GraphError`: unknown stream references, filter cycles, a single-value option given `null` or a list. Filter arguments must be strings, numbers or booleans.
- JavaScript has no separate float type, so `input(f, { ss: 1.0 })` writes `1`. `parseGraph` keeps Python's spelling (`1.0`) for JSON documents.
- `concat` rejects `v=0, a=0`.

### Changed

- Rewrite in TypeScript (decision of 23 Nov 2026). Phase 0: package scaffold (Node >= 24.12, ESM, zod, eslint, vitest), `make verify`, `make doctor`, `make hooks`, `make release`, and the golden-argv export script.
- The Python package moved unchanged to `reference/python/` from the closed PR 6 head `211d45bf428c35c66fbf595fe48278ea7ff55b74` (see `reference/python/SOURCE-COMMIT`). It is frozen, is not built or published, and is excluded from `make verify`. It is removed once the TypeScript parity suite is green.
- Removed the Python CI and PyPI publish workflows. No PyPI release will be made (ruling); the published `ffmpeg-zeo 0.1.0` stays as it is.

### Removed

- The cache-folder lookup for ffmpeg and ffprobe (`cacheDir`, `$XDG_CACHE_HOME/dt-ffmpeg`, `%LOCALAPPDATA%\dt-ffmpeg`, `~/.cache/dt-ffmpeg`) and the `cache` value of `source`. The order is now `FFMPEG_BINARY` / `FFPROBE_BINARY`, then `PATH`; nothing in the user's home is read. A host that keeps binaries elsewhere sets the variables. The `home` option of `ResolveOptions` is gone with it.

### Fixed

- The CLI never exits 0 after printing `ok: false`. `probe` refuses unreadable ffprobe output with `exitCode` 0, and the CLI returned that 0; it now exits 1 (and 1 for a process stopped without an exit code). `returncode` in the JSON keeps the real value.

## [0.1.0] - 2026-08-19

### Added

- Typed Pydantic graph IR for inputs, filters, outputs, stream references,
  global arguments, and explicit overwrite policies.
- Fluent Python API with stream selectors, multi-input filters, graph merging,
  and automatic `split` / `asplit` insertion for fan-out.
- Deterministic compilation from graph IR to FFmpeg argv.
- Synchronous and asynchronous runners with typed results, errors, timeouts,
  captured output, and progress events.
- Typed ffprobe models with convenience properties for duration, dimensions,
  codecs, bitrate, frame rate, and stream presence.
- Nine reusable recipes for conversion, thumbnails, H.264 transcoding, audio
  and cover extraction, scaling, clipping, subtitle burning, and concatenation.
- JSON-first Typer CLI for probing, compiling, running, recipes, catalogs,
  filter help, binary diagnostics, and version information.
- Optional stdio MCP server with tools for probing, graph compilation and
  execution, conversion, recipes, and FFmpeg capability discovery.
- FFmpeg and ffprobe resolution through environment variables, `PATH`, cache,
  or explicit BtbN LGPL binary download on supported Linux and Windows hosts.
- PEP 561 `py.typed` marker and Apache-2.0 package licensing.
- GitHub Actions CI and Trusted Publishing workflows for TestPyPI and PyPI.
- Full installation, Python, CLI, Graph JSON, MCP, architecture, and
  contributor documentation.

### Known limitations

- Python 3.12 or newer is required.
- macOS requires system-provided FFmpeg; automatic binary download is only
  available for supported Linux and Windows architectures.
- FFmpeg features vary by build. Use the live catalog and filter-help commands
  instead of assuming a codec or filter is present.
- ffmpeg-zeo is inspired by ffmpeg-python but is not a drop-in replacement.

[Unreleased]: https://github.com/zeroemployeeorg/ffmpeg-zeo/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/zeroemployeeorg/ffmpeg-zeo/releases/tag/v0.1.0
