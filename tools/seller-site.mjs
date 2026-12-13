// Writes one complete seller website (page, price list, assistant, bridge, network) into a folder.
// Used by tools/build.mjs for the samples and by tools/new-seller.mjs for real sellers.
import { mkdirSync, writeFileSync, copyFileSync, rmSync, cpSync } from 'node:fs';
import { photoFiles } from './photos.mjs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const shared = join(root, 'shared');
const kit = join(root, 'vendor/agentify-website');
const put = (p, s) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, s); };
const copy = (from, to) => { mkdirSync(dirname(to), { recursive: true }); copyFileSync(from, to); };

// The official runtime and stylesheet are copied unchanged into every site.
export function addKit(dir) {
  rmSync(join(dir, 'runtime'), { recursive: true, force: true });
  cpSync(join(kit, 'runtime'), join(dir, 'runtime'), { recursive: true });
  copy(join(kit, 'templates/assistant.css'), join(dir, 'assistant.css'));
}

// Writes the .network.json, the action bridge and the discovery files, then verifies them. Returns warnings, if any.
export function buildNetwork(dir, name) {
  const args = [join(dir, name + '.hocon'), '--manifest', join(dir, 'agent-manifest.json')];
  const script = join(kit, 'scripts/build_network.mjs');
  execFileSync(process.execPath, [script, ...args], { encoding: 'utf8' });
  const out = execFileSync(process.execPath, [script, ...args, '--check'], { encoding: 'utf8' });
  const warns = out.split('\n').filter((l) => /^WARN/i.test(l));
  return (warns.length ? warns.join('\n') + '\n' : '') + 'checked ok';
}

export async function writeSellerSite({ dir, spec, items: rawItems, now, demo_now }) {
  const { makeFiles, underscored } = await import('../shared/stall-kit.js');
  // Photos arrive as data URLs inside the items (that is how they are stored). On the site they are small files under img/.
  const { items, files: photos } = photoFiles(rawItems, !!spec.sample);
  rmSync(join(dir, 'img'), { recursive: true, force: true });
  for (const [name, data] of Object.entries(photos)) { mkdirSync(join(dir, 'img'), { recursive: true }); writeFileSync(join(dir, name), data); }
  const files = makeFiles(spec, items, { now, demo_now, free_router: (await import('./hosts.mjs')).freeRouter() });
  for (const [name, text] of Object.entries(files)) put(join(dir, name), text);
  for (const f of ['index.html', 'script.js', 'site.js', 'site-actions.js', 'stall.css']) copy(join(shared, 'stall-template', f), join(dir, f));
  copy(join(shared, 'stall-template/logo-mark.svg'), join(dir, 'logo-mark.svg'));
  copy(join(shared, 'stall-template/bridge/bridge-actions.js'), join(dir, 'bridge/bridge-actions.js'));
  for (const f of ['freshness.js', 'prefs.js', 'price-list.js', 'display-settings.js', 'theme.css', 'theme-mode.js']) copy(join(shared, f), join(dir, f));
  addKit(dir);
  return buildNetwork(dir, underscored(spec.slug) + '_stall');
}
