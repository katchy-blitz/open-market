// Makes a real seller website from a plain-text price list.
//   node tools/new-seller.mjs --name "Hill Farm" --kind farm --offers "milk, cheese and eggs" --prices prices.txt --out ../hill-farm
// prices.txt has one item per line, such as:   Tomatoes 2.40 per kg     Eggs 4.20 per dozen
// Optional: --currency USD  --location "..."  --hours "..."  --delivery "..."  --payment "..."  --whatsapp +123...  --email a@b.c
// Or:  node tools/new-seller.mjs --file my-stall.txt   (the file the "Sell here" form downloads)
// Then put the --out folder on any static web host (https). Update stock by opening the page's "Update today's stock" tab.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { writeSellerSite } from './seller-site.mjs';
import { parsePriceList, slugify, ROLES } from '../shared/stall-kit.js';

if (process.argv.includes('--help') || process.argv.length < 3) {
  console.log(`Turn a plain price list into a seller website with its own agent.

  node tools/new-seller.mjs --name "Hill Farm" --kind farm --prices examples/hill-farm/prices.txt --out ../hill-farm \
       --location "12 Market Road, Ikeja, Lagos, Nigeria" --whatsapp +2348000000000 --currency NGN

  --kind      one of: ${Object.keys(ROLES).filter((k) => k !== 'other').join(', ')}
  --prices    a text file, one item per line, like "Tomatoes 2.40 per kg"
  --out       the folder to write (put it on any https static host, see docs/TOOLKIT.md)
  Optional: --offers --description --currency --location --hours --delivery --payment --whatsapp --email
  See docs/TOOLKIT.md for what you get and how other agents use it.`);
  process.exit(0);
}
const args = {};
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, '')] = process.argv[i + 1];
// --file stall.txt: the file made by the "Sell here" form. Lines like "name: Hill Farm" first, then a blank line, then the prices.
let priceText = null;
if (args.file) {
  const [head, ...rest] = readFileSync(args.file, 'utf8').replace(/\r/g, '').split(/\n\s*\n/);
  for (const line of head.split('\n')) { const m = line.match(/^([a-z]+):\s*(.*)$/i); if (m && m[2]) args[m[1].toLowerCase()] ??= m[2].trim(); }
  priceText = rest.join('\n');
  args.prices ??= args.file; args.out ??= '../' + slugify(args.name || 'my-stall');
}
const need = (k) => { if (!args[k]) { console.error('Missing --' + k + '. See the top of tools/new-seller.mjs.'); process.exit(2); } return args[k]; };
const name = need('name'); const prices = need('prices'); const out = resolve(need('out'));
const kind = args.kind || 'other';
if (!ROLES[kind]) { console.error('--kind must be one of: ' + Object.keys(ROLES).join(', ')); process.exit(2); }
const items = parsePriceList(priceText ?? readFileSync(prices, 'utf8'));
if (!items.length) { console.error('No prices found in ' + prices + '. Write one item per line, like: Tomatoes 2.40 per kg'); process.exit(2); }
const spec = {
  slug: slugify(name), name, role: kind, sample: false, currency: args.currency || 'USD', offers: args.offers || 'goods',
  description: args.description || name, color: '#1c6b3c',
  profile: { location: args.location, hours: args.hours, delivery: args.delivery, payment: args.payment },
  contact: { whatsapp: args.whatsapp, email: args.email },
};
const result = await writeSellerSite({ dir: out, spec, items, now: Date.now() });
console.log('Made ' + out + ' with ' + items.length + ' items (' + result + ').\nNext: upload that folder to your web host, and open its page to check the prices.');
