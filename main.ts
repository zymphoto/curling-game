// Aurora Bonspiel — hand-in script for the make.fun "Make the best curling game" bounty.
//
// Run with Node 22 (standard library only, plus the vendored make.fun library):
//
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
//
// The game itself is the static site in game/ (index.html + plain ES modules, Canvas 2D,
// no dependencies and no network requests). This script copies game/ and screenshots/ beside
// it into the output directory (MAKEFUN_OUTPUT_DIR, or /output inside the grader) and writes
// dossier.json — the summary the judge reads — with buildDossier from ./vendor/makefun-game.ts.
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError } from './vendor/makefun-game.ts';
import type { DossierCaps } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// The scorer's own limits (reference/gate.json). text_max_bytes shapes the dossier; the rest
// refuse an entry the scorer would refuse, before it is ever uploaded.
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

function sha256(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/** Walk a directory and return every regular file's path, relative to `dir`, sorted. */
function listFiles(dir: string, prefix = ''): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) found.push(...listFiles(join(dir, entry.name), rel));
    else if (entry.isFile()) found.push(rel);
  }
  return found.sort();
}

const gameDir = join(here, 'game');
const shotsDir = join(here, 'screenshots');
const vendorFile = join(here, 'vendor', 'makefun-game.ts');

for (const [label, path] of [['game/', gameDir], ['screenshots/', shotsDir], ['vendor/makefun-game.ts', vendorFile]] as const) {
  if (!existsSync(path)) {
    console.error(`main.ts: ${label} is missing beside main.ts (looked in ${path})`);
    process.exit(1);
  }
}
if (!existsSync(join(gameDir, 'index.html'))) {
  console.error('main.ts: game/index.html is missing — the static game must start there');
  process.exit(1);
}

const shots = readdirSync(shotsDir).filter((name) => /\.(jpe?g|png)$/i.test(name)).sort();
if (shots.length < 3 || shots.length > 4) {
  console.error(`main.ts: screenshots/ must hold 3 or 4 images (found ${shots.length})`);
  process.exit(1);
}

// Start from a clean copy so a stale file from an earlier run can never end up in the dossier.
mkdirSync(out, { recursive: true });
rmSync(join(out, 'game'), { recursive: true, force: true });
rmSync(join(out, 'screenshots'), { recursive: true, force: true });
cpSync(gameDir, join(out, 'game'), { recursive: true });
cpSync(shotsDir, join(out, 'screenshots'), { recursive: true });

let dossier: Uint8Array;
try {
  dossier = buildDossier(out, caps);
} catch (err) {
  if (!(err instanceof DossierError)) throw err;
  console.error(`main.ts: no dossier.json written: buildDossier refused this entry: ${err.message}`);
  process.exit(1);
}
writeFileSync(join(out, 'dossier.json'), dossier);

// A short receipt on stdout: what was handed in, and how big it is.
const gameFiles = listFiles(join(out, 'game'));
const gameBytes = gameFiles.reduce((sum, f) => sum + statSync(join(out, 'game', f)).size, 0);
const shotBytes = shots.reduce((sum, f) => sum + statSync(join(out, 'screenshots', f)).size, 0);
console.log(`Aurora Bonspiel → ${relative(process.cwd(), out) || '.'}`);
console.log(`  game/         ${gameFiles.length} files, ${(gameBytes / 1024).toFixed(1)} KiB`);
console.log(`  screenshots/  ${shots.length} images (cover: ${shots[0]}), ${(shotBytes / 1024).toFixed(1)} KiB`);
console.log(`  vendor        makefun-game.ts sha256 ${sha256(vendorFile).slice(0, 16)}…`);
console.log(`  dossier.json  ${dossier.byteLength} bytes`);
