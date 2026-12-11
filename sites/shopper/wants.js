// Turns "2 kg salmon, 1 dozen eggs and 3 kg tomatoes" into [{query, qty, unit}].
// The page's own shopping-list form uses this, so it works with no AI key at all.
const UNITS = 'kg|kilos?|kilograms?|tons?|tonnes?|crates?|bags?|sacks?|dozen|trays?|cases?|rolls?|packs?|g|lb|lbs|punnets?|bunch(?:es)?';

export function parseWants(text) {
  let t = String(text);
  if (t.includes(':')) t = t.slice(t.indexOf(':') + 1);
  t = t.replace(/\?|!/g, ' ').replace(/\b(please|today|now)\b/gi, ' ');
  t = t.replace(/^\s*(who sells|who has|i need|i want|i would like|get me|find me|find|buy|order)\s+/i, '');
  // "300 bags or 50kg bag of rice": a quantity with no item name borrows the name that follows.
  const re = new RegExp('^(?:(\\d+(?:\\.\\d+)?)\\s*(' + UNITS + ')?\\s*(?:of\\s+)?)?(?:a |an |the |some )?(.*)$', 'i');
  const wants = []; const pending = [];
  for (const piece of t.split(/,|\band\b|&|\bor\b/i)) {
    const m = piece.trim().match(re);
    if (!m) continue;
    let name = m[3].replace(/[^A-Za-z0-9' ]/g, ' ').replace(/\s+/g, ' ').trim();
    // "50 kg bag of rice" means one 50 kg bag: drop the container word, keep the weight.
    name = name.replace(/^(?:bags?|sacks?)(?:\s+of)?\s+/i, '').replace(/^of\s+/i, '');
    const w = { query: name, qty: m[1] ? Number(m[1]) : 1 };
    if (m[2]) w.unit = m[2].toLowerCase();
    // "300 bags of 50kg bag": a size and a container but no product.
    const packOnly = name.replace(/\b\d+(?:\.\d+)?\s*(?:kg|kilos?|g|lbs?|tons?|tonnes?|l|litres?|liters?)\b/gi, ' ').replace(/\b(?:bags?|sacks?|crates?|boxes|box|cases?|trays?|packs?|rolls?|of|a|the)\b/gi, ' ').replace(/\s+/g, ' ').trim();
    if (name && !packOnly) { wants.push({ ...w, query: name, needs_product: true, pack: (name.match(/\b(bags?|sacks?|crates?|boxes|box|cases?|trays?|packs?|rolls?)\b/i) || [])[1] || 'bags' }); continue; }
    if (name.length < 2 || !/[a-z]/i.test(name)) { if (m[1]) pending.push(w); continue; }
    for (const p of pending.splice(0)) wants.push({ ...p, query: name });
    wants.push(w);
  }
  const seen = new Set();
  return wants.filter((w) => !seen.has(w.query.toLowerCase()) && seen.add(w.query.toLowerCase()));
}
