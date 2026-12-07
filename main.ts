// PITCHBLITZ hand-in program (Node 22, standard library only).
//
// What it does: copies this repository's game/ and screenshots/ folders into
// the output directory and writes dossier.json there, built by the vendored
// make.fun library (vendor/makefun-game.ts) under the scorer's caps.
// The grader runs it with /output as the target; anywhere else, set
// MAKEFUN_OUTPUT_DIR to choose the target:
//
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
//
// If the entry breaks a cap, buildDossier throws; this program then walks
// the output itself and prints every violation it can find (not just the
// first), so a local run tells you everything to fix before you submit.

import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { closeSync, lstatSync, openSync, readdirSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildDossier,
  DOSSIER_MAX_BYTES,
  DOSSIER_MAX_IMAGES,
  DossierError,
  GAME_PATH_MAX_BYTES,
  INDEX_HTML_MAX_BYTES,
  type DossierCaps,
} from './vendor/makefun-game.ts';

const repoDir = fileURLToPath(new URL('.', import.meta.url));
const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// The scorer's caps for this competition.
const CAPS: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

mkdirSync(outDir, { recursive: true });
cpSync(join(repoDir, 'game'), join(outDir, 'game'), { recursive: true });
mkdirSync(join(outDir, 'screenshots'), { recursive: true });
if (existsSync(join(repoDir, 'screenshots'))) {
  cpSync(join(repoDir, 'screenshots'), join(outDir, 'screenshots'), { recursive: true });
}

try {
  const dossier = buildDossier(outDir, CAPS);
  writeFileSync(join(outDir, 'dossier.json'), dossier);
  console.log(`main.ts: wrote ${join(outDir, 'dossier.json')} (${dossier.length} bytes)`);
} catch (err) {
  if (!(err instanceof DossierError)) throw err;
  console.error('main.ts: dossier refused — no dossier.json written.');
  for (const line of collectViolations(outDir, CAPS)) console.error('  ' + line);
  console.error(`  (buildDossier stopped at: ${err.message})`);
  process.exitCode = 1;
}

// ------------------------------------------------------------ diagnostics --
// A self-contained re-check of the caps over an output directory, written so
// a refused run can list every problem in one go. It only reads directory
// listings, file sizes and the first bytes of each screenshot.

const fmt = (n: number): string => n.toLocaleString('en-US');

function isDir(path: string): boolean {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
}

function listOrReport(path: string, label: string, problems: string[]) {
  try {
    return readdirSync(path, { withFileTypes: true });
  } catch {
    problems.push(`${label} cannot be read`);
    return [];
  }
}

function checkGameTree(root: string, caps: DossierCaps, problems: string[]): void {
  const gameDir = join(root, 'game');
  if (!isDir(gameDir)) {
    problems.push('game/ is missing or not a directory');
    return;
  }
  const maxEntries = caps.game_max_files ?? Number.POSITIVE_INFINITY;
  const maxBytes = caps.game_max_bytes ?? Number.POSITIVE_INFINITY;
  const maxPath = caps.game_path_max_bytes ?? GAME_PATH_MAX_BYTES;

  let entryCount = 0;
  let byteTotal = 0;
  let indexBytes = -1;
  const longPaths: string[] = [];
  const perTopDir = new Map<string, number>();
  const biggest: { path: string; bytes: number }[] = [];

  const pending: string[] = [''];
  while (pending.length > 0) {
    const rel = pending.pop() as string;
    const shown = rel === '' ? 'game/' : `game/${rel}/`;
    for (const entry of listOrReport(rel === '' ? gameDir : join(gameDir, rel), shown, problems)) {
      const relPath = rel === '' ? entry.name : `${rel}/${entry.name}`;
      entryCount++;
      const pathBytes = Buffer.byteLength(relPath);
      if (pathBytes > maxPath) {
        longPaths.push(`game/${relPath} has a ${fmt(pathBytes)}-byte path (max ${fmt(maxPath)})`);
      }
      const stat = lstatSync(join(gameDir, relPath));
      if (stat.isDirectory()) {
        pending.push(relPath);
      } else if (stat.isFile()) {
        byteTotal += stat.size;
        biggest.push({ path: relPath, bytes: stat.size });
        if (relPath === 'index.html') indexBytes = stat.size;
      } else {
        problems.push(`game/${relPath} is a link or special file (plain files only)`);
      }
      if (rel !== '') {
        const top = relPath.split('/')[0];
        perTopDir.set(top, (perTopDir.get(top) ?? 0) + 1);
      }
    }
  }

  problems.push(...longPaths.slice(0, 5));
  if (longPaths.length > 5) {
    problems.push(`…and ${fmt(longPaths.length - 5)} more over-long paths under game/`);
  }
  if (entryCount > maxEntries) {
    const top = [...perTopDir.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([name, count]) => `game/${name}/ (${fmt(count)})`);
    problems.push(`game/ holds ${fmt(entryCount)} entries (max ${fmt(maxEntries)})${top.length ? `; most in ${top.join(', ')}` : ''}`);
  }
  if (byteTotal > maxBytes) {
    const top = biggest
      .sort((a, b) => b.bytes - a.bytes)
      .slice(0, 3)
      .map((f) => `game/${f.path} (${fmt(f.bytes)} bytes)`);
    problems.push(`game/ files total ${fmt(byteTotal)} bytes (max ${fmt(maxBytes)}); largest: ${top.join(', ')}`);
  }
  if (indexBytes < 0) problems.push('game/index.html is missing');
  else if (indexBytes > INDEX_HTML_MAX_BYTES) {
    problems.push(`game/index.html is ${fmt(indexBytes)} bytes (max ${fmt(INDEX_HTML_MAX_BYTES)})`);
  }
}

function checkScreenshots(root: string, caps: DossierCaps, problems: string[]): void {
  const shotsDir = join(root, 'screenshots');
  if (!isDir(shotsDir)) {
    problems.push('screenshots/ is missing or not a directory');
    return;
  }
  const maxCount = Math.min(caps.screenshots?.max ?? DOSSIER_MAX_IMAGES, DOSSIER_MAX_IMAGES);
  const maxBytes = Math.min(caps.screenshots?.max_bytes ?? DOSSIER_MAX_BYTES, DOSSIER_MAX_BYTES);
  const names = listOrReport(shotsDir, 'screenshots/', problems)
    .filter((e) => e.isFile() && !e.name.startsWith('.'))
    .map((e) => e.name)
    .sort();

  if (names.length === 0) problems.push('screenshots/ holds no image');
  if (names.length > maxCount) {
    problems.push(`screenshots/ holds ${fmt(names.length)} files (max ${fmt(maxCount)}): ${names.join(', ')}`);
  }
  const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  for (const name of names) {
    if (!/^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/.test(name)) {
      problems.push(`screenshots/${name}: names are letters, digits and . _ -, 1–128 chars, not starting with . or -`);
    }
    const path = join(shotsDir, name);
    const size = lstatSync(path).size;
    if (size > maxBytes) {
      problems.push(`screenshots/${name} is ${fmt(size)} bytes (max ${fmt(maxBytes)})`);
    }
    const head = Buffer.alloc(8);
    const fd = openSync(path, 'r');
    try {
      readSync(fd, head, 0, 8, 0);
    } finally {
      closeSync(fd);
    }
    const isPng = head.equals(pngMagic);
    const isJpeg = head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
    if (!isPng && !isJpeg) problems.push(`screenshots/${name} is neither PNG nor JPEG`);
  }
}

function collectViolations(root: string, caps: DossierCaps): string[] {
  const problems: string[] = [];
  try {
    checkGameTree(root, caps, problems);
    checkScreenshots(root, caps, problems);
  } catch {
    // A file vanished mid-scan; whatever was collected still helps.
  }
  return problems;
}

