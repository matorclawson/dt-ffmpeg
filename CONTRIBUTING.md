# Contributing to dt-ffmpeg

Bug fixes, tests, documentation and focused feature proposals are welcome.

## Development setup

You need Node.js 24.12 or newer and ffmpeg with ffprobe (on `PATH`, or named by `FFMPEG_BINARY` and `FFPROBE_BINARY`).

```bash
make setup     # npm ci, from the lockfile
make doctor    # Node version and where ffmpeg and ffprobe were found
make hooks     # optional: run make verify before every push
```

## Make changes

- Represent jobs as graph IR and compile before running; never build a shell command line.
- Prefer a recipe for a common operation; a new recipe gets a golden argv (when the Python package had it) or a labelled snapshot argv, plus an integration test against ffmpeg 8.1.2.
- Never assume a filter exists in every ffmpeg build.
- Keep overwrite behaviour explicit and ffmpeg non-interactive.
- Add or update tests for every behaviour change; list every intentional difference from the Python package in the changelog.
- Dependencies are pinned exactly; a new version is taken only once it has been published for at least 14 days.

## Checks

```bash
make verify    # typecheck, lint, unit and parity tests, build
```

The integration suite runs only with `DT_FFMPEG_INTEGRATION=1` and an ffmpeg 8.1.2 binary; elsewhere it is skipped, never run against another version. Fixtures are generated with lavfi; do not commit media.

## Pull requests

Keep pull requests focused and explain:

1. The problem and the intended behaviour.
2. Any change to the public API, the graph JSON, the CLI or the MCP tools.
3. The commands used to verify it, and the ffmpeg version and platform.

Do not commit media you cannot redistribute, build output, credentials or ffmpeg binaries.

## Versioning and releases

dt-ffmpeg follows Semantic Versioning; before 1.0 a minor release may break the API. `make release` builds a source archive and its `.sha256` from an existing `v<version>` tag on the main branch and never overwrites an existing archive.

The frozen Python package in `reference/python/` is not changed.

## Reporting issues

Open an issue with a minimal reproduction, the compiled argv, the platform, the Node.js and ffmpeg versions. Remove private paths, media and credentials first.
