# Running dt-ffmpeg

dt-ffmpeg (TypeScript) is a **library**. It has no listener, no port, no health URL and no launchd job. Phase 0 contains only the scaffold; the library, CLI and MCP server come in later phases.

## Runtime
Node >= 24.12, and `ffmpeg` + `ffprobe` via `FFMPEG_BINARY` / `FFPROBE_BINARY` or on PATH; the library's `doctor()` reports which one was used. Tests make their scratch folders through `tests/helpers/scratch.ts`, under `TMPDIR` when it is set. Integration tests require ffmpeg **8.1.2** exactly. Nothing is downloaded.

## Commands (run as: any user, in the repository root, for gates; sudo not needed)
```
make setup     # npm ci
make verify    # typecheck + lint + test + build, the gate
make doctor    # JSON: node, ffmpeg and ffprobe versions; exit 0 only when usable
```

## Configuration (names only)
| Variable | Meaning |
|---|---|
| `FFMPEG_BINARY`, `FFPROBE_BINARY` | absolute paths to the binaries |

No secrets are needed.

## Smoke command
`make doctor` exits 0 and prints `"ok": true`.

## Data directory
None.
