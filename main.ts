// main.ts — the token launch radar entrypoint (Node 22, standard library only).
//
// Reads the sealed snapshot, scores every pre-token protocol with the model
// in lib/model.ts, and writes the ranked board, the dashboard data, the
// dashboard files, the screenshots and the dossier into the output directory.
//
// Usage:
//   MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
//   node main.ts --input /input/snapshot.json --output /output
//
// The input defaults to /input/snapshot.json (the grading sandbox path).
// The output defaults to MAKEFUN_OUTPUT_DIR, then --output, then "out".

import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildDossier } from "./vendor/makefun-board.ts";
import { MODEL, MODEL_VERSION, selectBoard } from "./lib/model.ts";

function argValue(argv: string[], flag: string): string | undefined {
  const i = argv.indexOf(flag);
  if (i >= 0 && i + 1 < argv.length) return argv[i + 1];
  return undefined;
}

// Every file 0644 and every directory 0755 inside the output directory
// (never the output directory itself, which the grader owns).
function ensureOutputModes(root: string): void {
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const p = join(root, entry.name);
    if (entry.isDirectory()) {
      chmodSync(p, 0o755);
      ensureOutputModes(p);
    } else if (entry.isFile()) {
      chmodSync(p, 0o644);
    }
  }
}

function main(): void {
  const argv = process.argv.slice(2);
  // The repo lives beside this file, not under the working directory: the
  // grader runs with CWD=/, so resolve repo files from the script itself.
  const scriptDir = dirname(fileURLToPath(import.meta.url));
  const inputDir = process.env.MAKEFUN_INPUT_DIR ?? "/input";
  const inputPath = argValue(argv, "--input") ?? join(inputDir, "snapshot.json");
  const outDir =
    argValue(argv, "--output") ??
    process.env.MAKEFUN_OUTPUT_DIR ??
    "out";

  const snapshot = JSON.parse(readFileSync(inputPath, "utf8"));
  const board = selectBoard(snapshot);

  // Guard the board before anything is written: ranks must run 1..N with no
  // gaps, and the implied value must not rise as rank ascends. A board that
  // fails either is not a ranking, so refuse to write it.
  for (let i = 0; i < board.rows.length; i++) {
    if (board.rows[i].rank !== i + 1) {
      throw new Error(`radar: rank ${board.rows[i].rank} at position ${i + 1}`);
    }
    if (i > 0 && board.rows[i].implied_value_usd > board.rows[i - 1].implied_value_usd) {
      throw new Error(
        `radar: implied value rises at rank ${board.rows[i].rank}`,
      );
    }
  }

  const out = resolve(outDir);
  mkdirSync(out, { recursive: true });
  mkdirSync(join(out, "dashboard"), { recursive: true });
  mkdirSync(join(out, "screenshots"), { recursive: true });

  // The ranked board: 226 rows, ranks 1..N, implied values non-increasing.
  // Written compactly on one line: a pretty-printed board would run to
  // thousands of lines of generated JSON, and the board's content is data,
  // not code an author writes by hand.
  writeFileSync(
    join(out, "board.json"),
    JSON.stringify({ rows: board.rows }) + "\n",
    "utf8",
  );

  // The dashboard's data, as one global the page reads. It carries the
  // snapshot's own figures, the model's constants, and the board itself, so
  // the page renders with no network at all.
  const radar = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model: MODEL,
    model_version: MODEL_VERSION,
    watchlist: snapshot.watchlist,
    watchlist_size: board.watchlistSize,
    board_size: board.rows.length,
    early_size: board.earlySize,
    live_size: board.setAsideSize,
    rows: board.rows,
  };
  writeFileSync(
    join(out, "data.js"),
    `window.RADAR=${JSON.stringify(radar)};\n`,
    "utf8",
  );

  // The dashboard files and the screenshots, copied whole into the output.
  // They live beside this file in the repo, so resolve them from the
  // script's own directory: the grader runs with CWD=/, where a relative
  // "dashboard" names no file.
  cpSync(join(scriptDir, "dashboard"), join(out, "dashboard"), { recursive: true });
  const shotsSrc = join(scriptDir, "screenshots");
  if (existsSync(shotsSrc)) {
    cpSync(shotsSrc, join(out, "screenshots"), { recursive: true });
  }

  // The dossier, built from the output directory by the kit's own library.
  // It refuses an empty screenshots folder, so the first run (before the
  // screenshots are captured) writes everything but the dossier and says so;
  // run again once the screenshots exist and it is written.
  const shots = existsSync(join(out, "screenshots"))
    ? readdirSync(join(out, "screenshots")).filter((f) => !f.startsWith("."))
    : [];
  if (shots.length === 0) {
    ensureOutputModes(out);
    console.log(
      "radar: no screenshots in screenshots/ yet — board, data and dashboard written; capture the screenshots, then run again to write dossier.json.",
    );
    console.log(
      `radar: wrote ${board.rows.length} rows to ${join(out, "board.json")}`,
    );
    return;
  }
  const dossier = buildDossier(out, { text_max_bytes: 65536 });
  writeFileSync(join(out, "dossier.json"), dossier);
  ensureOutputModes(out);
  console.log(
    `radar: wrote ${board.rows.length} rows, ${shots.length} screenshots and dossier.json to ${out}`,
  );
}

main();
