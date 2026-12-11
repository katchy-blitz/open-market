// Removes files and folders that earlier versions of Open Market left behind.
// A copy-and-paste over an old folder adds and replaces files but never deletes, so this does the deleting.
// It only removes the exact paths listed below. It never touches live/, vendor/, config/ or anything you added.
// It runs by itself at the start of "node tools/build.mjs" and "node tools/serve-all.mjs", and you can run it on its own.
import { rm, stat } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const STALE = [
  'sites/builder', 'shared/runtime', 'shared/zip.js', 'shared/live-stock.js', 'shared/settings-ui.js', 'shared/stall-template/stall.js',
  'sites/shopper/app.js', 'sites/shopper/scripted-model.js', 'sites/shopper/selfchecks.js', 'sites/shopper/live-stock.js', 'sites/shopper/settings-ui.js',
  'sites/shopper/open_market_directory.network.json', 'sites/shopper/open_market_shopper.network.json', 'sites/shopper/runtime/agentic-runtime.js',
  'tools/check-conformance.mjs', 'tools/serve_all.py',
  ...['agrisupply-coop', 'blue-harbor-fish', 'coastline-seafood-wholesale', 'corner-basket-grocer', 'green-valley-farm', 'metro-fresh-wholesale', 'sunrise-orchard', 'village-green-market'].map((s) => 'sites/stall-' + s + '/runtime/agentic-runtime.js'),
];

export async function cleanup(quiet = false) {
  const removed = [];
  for (const rel of STALE) {
    const p = join(root, rel);
    try { await stat(p); } catch { continue; }
    await rm(p, { recursive: true, force: true }); removed.push(rel);
  }
  // A folder left empty by the above (for example sites/shopper/runtime holding only the old file) is removed too.
  for (const rel of ['sites/shopper/runtime']) { try { await rm(join(root, rel), { recursive: false }); removed.push(rel + '/'); } catch { /* not empty or absent */ } }
  if (removed.length || !quiet) console.log(removed.length ? 'Removed ' + removed.length + ' old file(s) from earlier versions:\n  ' + removed.join('\n  ') : 'No old files to remove.');
  return removed;
}
if (process.argv[1] && process.argv[1].endsWith('cleanup-old-files.mjs')) await cleanup();
