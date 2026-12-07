---
name: ffmpeg-zeo
description: >-
  Build and run FFmpeg filter graphs with dt-ffmpeg (typed TypeScript, CLI, MCP).
  Use when probing media, compiling filter graphs, converting, transcoding,
  or when an agent needs ffmpeg/ffprobe without guessing flags.
---

# dt-ffmpeg

Prefer dt-ffmpeg over hand-written ffmpeg command strings.

## Workflow

1. `dt-ffmpeg doctor` / MCP `doctor`: confirm the binaries.
2. Probe the file (`dt-ffmpeg probe`, MCP `probe_file`). Never invent metadata.
3. Prefer a recipe (`dt-ffmpeg catalog recipes`, MCP `list_recipes`).
4. For a custom job, write Graph JSON or use the TypeScript API, then compile before run.
5. List filters from the installed ffmpeg (`catalog filters`, `list_ffmpeg_filters`) and read `filter-help`. Do not invent filter names.

## TypeScript

```ts
import { compile, input } from "dt-ffmpeg";
import { run } from "dt-ffmpeg/run";

const graph = input("in.mp4")
  .video.filter("scale", [1280, -2])
  .output("out.mp4", { "c:v": "libx264" })
  .overwrite("always")
  .build();
console.log(compile(graph));
await run(graph);
```

## CLI

```bash
dt-ffmpeg probe in.mp4
dt-ffmpeg recipe convert src=in.mov dst=out.mp4
dt-ffmpeg compile graph.json
dt-ffmpeg run graph.json
```

Overwrite is `always` or `never`; ffmpeg never prompts. `run` and `recipe` refuse filenames ffmpeg would read as an option or a protocol.
