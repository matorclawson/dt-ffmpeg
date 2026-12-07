# dt-ffmpeg

Typed, tested ffmpeg filter graphs for TypeScript applications, scripts and coding agents.

> **Status:** the TypeScript rewrite is feature-complete for its first release but not yet released; nothing is published to npm. The Python package `ffmpeg-zeo 0.1.0` it replaces is frozen in [`reference/python/`](reference/python/) and stays on PyPI unchanged; see the last section.

dt-ffmpeg gives one media job one portable representation: build a graph with the fluent API or as JSON, inspect the exact argv, then run it from TypeScript, the CLI or an MCP client.

- Graph IR validated with zod; JSON in and out
- Fluent graphs with stream selectors, filter pads, multi-input filters and automatic `split` / `asplit`
- `run` with stdin/stdout pipes, live progress, timeouts and `AbortSignal`; typed `probe`
- Recipes, including a measured loudness step that checks its own result
- JSON-first CLI and a stdio MCP server with no extra dependency
- Filter and codec lists read from the ffmpeg you actually have
- No ffmpeg binary bundled, nothing downloaded

## Requirements

- Node.js 24.12 or newer
- `ffmpeg` and `ffprobe`. Lookup order for each: `FFMPEG_BINARY` / `FFPROBE_BINARY` (when it names an executable file), then `PATH`. Nothing in your home folder is searched; if your binaries live elsewhere, set the variables. `dt-ffmpeg doctor` shows what was found.

The integration suite is pinned to ffmpeg 8.1.2.

## Quick start

```ts
import { compile, input } from "dt-ffmpeg";
import { probe } from "dt-ffmpeg/probe";
import { run } from "dt-ffmpeg/run";

const info = await probe("input.mp4");

const graph = input("input.mp4")
  .video.filter("scale", [1280, -2])
  .output("output.mp4", { "c:v": "libx264", crf: 23 })
  .overwrite("always")
  .build();

console.log(compile(graph)); // ["ffmpeg", "-i", "input.mp4", ...] — review before running
await run(graph);
```

`run` rejects with `FFmpegError` (argv, exit code, the end of stderr); a missing executable is `BinaryNotFoundError`. ffmpeg never prompts: stdin is closed unless you pass input, and the overwrite policy is always explicit.

## Recipes

Recipes return a `Graph`; compiling and running stay in your hands.

| Recipe | Notes |
|---|---|
| `convert`, `thumbnail`, `transcodeH264`, `extractAudio`, `extractCover`, `scale`, `clip`, `burnSubtitles`, `concatDemuxer` | the nine recipes of the Python package, with the same argv |
| `framemd5`, `pcmPipeOut`, `ambientBed`, `mixOneShots`, `duckedMix` | studio audio and verification jobs |
| `detectSilence`, `detectBlack` | ranges parsed from `silencedetect` / `blackdetect` |

`listRecipes()` and `runRecipe(name, args)` use the Python spellings (`transcode_h264`) for the CLI and MCP.

### Loudness

- `loudnessBoost(src, dst, options)`: two-pass `loudnorm` to -16 LUFS integrated, true peak -1.5 dBTP, LRA 11; re-measures the output and fails unless it lands within 0.5 LU, at or under -1.0 dBTP, and without the loudness range dropping by more than 2 LU.
- `measuredGain(src, dst, options)`: one constant `volume` gain to the target, kept under a true-peak ceiling, accepted down to a floor and refused below it; no limiter, compressor or dynamic processing.

Both write the output to a temporary name and rename it only after the checks pass, never change the input, and return (or attach to the error) a JSON report with the measurements before and after.

## Graph JSON

A graph is plain data (`inputs`, `filters`, `outputs`, `global_args`, `overwrite`). `parseGraph` validates a document; `compile` turns it into argv without running anything. This is the boundary to review machine-written jobs at.

For graphs built from untrusted data, `assertLocalFilenames(graph)` refuses filenames that ffmpeg would read as an option or a protocol. It checks filenames only: filters that open files and formats that read further names are not examined.

## CLI

```bash
dt-ffmpeg doctor
dt-ffmpeg probe input.mp4
dt-ffmpeg compile graph.json          # or - for stdin
dt-ffmpeg run graph.json
dt-ffmpeg recipe convert src=input.mov dst=output.mp4
dt-ffmpeg catalog recipes|filters|codecs
dt-ffmpeg filter-help volume
dt-ffmpeg version
```

Output is JSON. `run` and `recipe` apply `assertLocalFilenames` first.

## MCP

`dt-ffmpeg-mcp` is a stdio MCP server (newline-delimited JSON-RPC: `initialize`, `ping`, `tools/list`, `tools/call`) with the Python server's ten tools: `doctor`, `probe_file`, `compile_graph_json`, `run_graph`, `convert_file`, `list_ffmpeg_filters`, `list_ffmpeg_codecs`, `ffmpeg_filter_help`, `list_recipes`, `run_named_recipe`.

```json
{ "mcpServers": { "dt-ffmpeg": { "command": "dt-ffmpeg-mcp" } } }
```

It is for a trusted local caller, not a sandbox: a graph can read and write any path the user can.

## Development

```bash
make setup     # npm ci
make verify    # typecheck, lint, unit and parity tests, build
make doctor
```

Integration tests run against a real ffmpeg 8.1.2 when `DT_FFMPEG_INTEGRATION=1`. See [CONTRIBUTING.md](CONTRIBUTING.md) and [CHANGELOG.md](CHANGELOG.md); differences from the Python package are listed in the changelog.

## The Python package

`ffmpeg-zeo 0.1.0` (Python 3.12+, `import ffmpeg_zeo`) is frozen in [`reference/python/`](reference/python/) and published on PyPI as before. It is not developed further and is not part of `make verify`; its golden argv are what the TypeScript parity suite checks against.

## License

Apache-2.0. ffmpeg and ffprobe are separate programs with their own licenses and are not distributed here. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
