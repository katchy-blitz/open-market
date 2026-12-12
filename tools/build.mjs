// Generates every sample site from the shared code and the official Cognizant kit, then runs the kit's own
// network builder on each one (it writes the .network.json, the action bridge and the discovery files, and checks them).
// Run:  node tools/build.mjs
import './node-check.mjs';
import { mkdirSync, writeFileSync, copyFileSync, readdirSync, readFileSync, rmSync, cpSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { addKit, buildNetwork, writeSellerSite } from './seller-site.mjs';
import { STALLS, DEMO_NOW } from './sample-stalls.mjs';
import { loadDeploy, sellerUrl } from './hosts.mjs';
import { buildShopper } from './shopper-site.mjs';
import { cleanup } from './cleanup-old-files.mjs';
await cleanup(true);

const deploy = loadDeploy();

execFileSync(process.execPath, [join(dirname(fileURLToPath(import.meta.url)), 'sync-rules.mjs')]);
// Loaded after the sync above, so the newest official wording is always used.
const { underscored, toolNameFor } = await import('../shared/stall-kit.js');
const { GROUNDING_RULES, PARTNER_RULES, CRUSE_RULES } = await import('../shared/rules.generated.js?v=' + Date.now());

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const shared = join(root, 'shared');
const kit = join(root, 'vendor/agentify-website');
const site = (d) => join(root, 'sites', d);
const put = (p, s) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, s); };
const copy = (from, to) => { mkdirSync(dirname(to), { recursive: true }); copyFileSync(from, to); };

const baseOf = (st) => sellerUrl(st.slug, deploy);
const networkOf = (st) => baseOf(st) + underscored(st.slug) + '_stall';
const bySlug = Object.fromEntries(STALLS.map((s) => [s.slug, s]));

// Remove sample seller folders from older versions
for (const d of readdirSync(join(root, 'sites'))) if (d.startsWith('stall-') && !STALLS.some((s) => s.dir === d)) rmSync(join(root, 'sites', d), { recursive: true, force: true });

const log = [];
// ---- sample sellers ----
for (const s of STALLS) {
  const dir = site(s.dir);
  const spec = { ...s.spec, base: baseOf(s), suppliers: (s.suppliers || []).map((slug) => ({ name: bySlug[slug].spec.name, network_url: networkOf(bySlug[slug]), page: baseOf(bySlug[slug]) })) };
  const inv0 = s.items.map((i) => ({ ...i }));
  const res = await writeSellerSite({ dir, spec, items: inv0, now: Date.parse(s.checkin), demo_now: DEMO_NOW });
  // keep the check-in time chosen for the sample
  const invPath = join(dir, 'inventory.json'); const inv = JSON.parse(readFileSync(invPath, 'utf8')); inv.last_checkin_at = s.checkin; writeFileSync(invPath, JSON.stringify(inv, null, 2));
  log.push(s.dir + ': ' + res);
}

// ---- the shopper ----
{
  const sellers = STALLS.map((s) => ({ id: s.slug, name: s.spec.name, role: s.spec.role, base: baseOf(s), sample: true, network: networkOf(s) }));
  const r = await buildShopper({ deploy, sellers });
  log.push('shopper: ' + r.result);
}
console.log(log.join('\n'));
