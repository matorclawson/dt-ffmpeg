import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";

import { compile } from "./compile.js";
import { FFmpegError, GraphError } from "./errors.js";
import { assertLocalFilenames } from "./filenames.js";
import { parseGraph } from "./ir.js";
import { doctor, resolveBinaries } from "./bins.js";
import { filterHelp, listCodecs, listFilters } from "./catalog.js";
import { probe } from "./probe.js";
import { listRecipes, runRecipe } from "./recipes.js";
import { run } from "./run.js";

/** Where the CLI reads and writes. Tests pass fakes; `bin/dt-ffmpeg` passes the process streams. */
export interface CliIo {
  stdin: () => string;
  out: (text: string) => void;
}

const USAGE = `usage: dt-ffmpeg <command> [args]

  compile [graph.json|-]          print the argv for a graph as JSON
  run [graph.json|-]              run a graph (local filenames only)
  probe <file>                    ffprobe summary as JSON
  recipe <name> [key=value ...]   run a named recipe
  catalog recipes|filters|codecs  list recipe names, ffmpeg filters or codecs
  filter-help <name>              ffmpeg's help text for one filter
  doctor                          where ffmpeg and ffprobe were found
  version                         package and binary versions
`;

function packageVersion(): string {
  const text = readFileSync(new URL("../package.json", import.meta.url), "utf8");
  return (JSON.parse(text) as { version: string }).version;
}

function loadGraph(source: string | undefined, io: CliIo) {
  const text = source === undefined || source === "-" ? io.stdin() : readFileSync(source, "utf8");
  return parseGraph(text);
}

/** Run one CLI invocation and return the exit code. Output is JSON on `io.out`. */
export async function cli(argv: string[], io: CliIo): Promise<number> {
  const print = (payload: unknown): void => io.out(`${JSON.stringify(payload, null, 2)}\n`);
  const [command, ...rest] = argv;
  try {
    switch (command) {
      case "compile": {
        const { positionals, values } = parseArgs({ args: rest, allowPositionals: true, options: { cmd: { type: "string" } } });
        const graph = loadGraph(positionals[0], io);
        print({ argv: compile(graph, values.cmd === undefined ? {} : { cmd: values.cmd }) });
        return 0;
      }
      case "run": {
        const { positionals } = parseArgs({ args: rest, allowPositionals: true, options: {} });
        const graph = loadGraph(positionals[0], io);
        assertLocalFilenames(graph);
        const result = await run(graph);
        print({ ok: true, argv: result.argv, stderr: result.stderr.toString("utf8").slice(-4000) });
        return 0;
      }
      case "probe": {
        const { positionals } = parseArgs({ args: rest, allowPositionals: true, options: {} });
        const file = positionals[0];
        if (file === undefined) throw new GraphError("probe needs a file");
        print(await probe(file));
        return 0;
      }
      case "recipe": {
        const [name, ...pairs] = rest;
        if (name === undefined) throw new GraphError("recipe needs a name");
        const args: Record<string, string> = {};
        for (const pair of pairs) {
          const at = pair.indexOf("=");
          if (at <= 0) throw new GraphError(`recipe arguments are key=value, got ${pair}`);
          args[pair.slice(0, at)] = pair.slice(at + 1);
        }
        const graph = runRecipe(name, args);
        assertLocalFilenames(graph);
        const result = await run(graph);
        print({ ok: true, recipe: name, argv: result.argv });
        return 0;
      }
      case "catalog": {
        if (rest[0] === "filters") print(await listFilters());
        else if (rest[0] === "codecs") print(await listCodecs());
        else if (rest[0] === "recipes") print(listRecipes());
        else throw new GraphError("catalog supports: recipes, filters, codecs");
        return 0;
      }
      case "filter-help": {
        const name = rest[0];
        if (name === undefined) throw new GraphError("filter-help needs a filter name");
        io.out(await filterHelp(name));
        return 0;
      }
      case "doctor": {
        const report = doctor();
        print(report);
        return report.ok ? 0 : 1;
      }
      case "version": {
        const payload: Record<string, unknown> = { "dt-ffmpeg": packageVersion() };
        try {
          const found = resolveBinaries();
          payload["ffmpeg"] = found.ffmpeg;
          payload["ffprobe"] = found.ffprobe;
        } catch (error) {
          payload["binary_error"] = (error as Error).message;
        }
        print(payload);
        return 0;
      }
      default:
        io.out(USAGE);
        return command === undefined || command === "help" || command === "--help" ? 0 : 2;
    }
  } catch (error) {
    if (error instanceof FFmpegError) {
      print({ ok: false, error: error.message, returncode: error.exitCode, stderr: error.stderr.toString("utf8").slice(-4000) });
      // A failure never exits 0: probe refuses unreadable ffprobe output with exitCode 0, and a
      // stopped process has none. `returncode` above keeps the real value.
      return error.exitCode !== null && error.exitCode !== 0 ? error.exitCode : 1;
    }
    print({ ok: false, error: (error as Error).message });
    return 2;
  }
}
