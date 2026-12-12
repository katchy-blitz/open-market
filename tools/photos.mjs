// Product photos. Sellers upload up to two small photos per item. The browser shrinks each one first (see sites/shopper/market.js);
// the server checks it again and keeps it as a data URL inside the stall's data file (so it is saved with the stall).
// On the stall's own site each photo is a small file under img/ and inventory.json lists its path.
export const MAX_PHOTOS_PER_ITEM = 2;
export const MAX_PHOTOS_PER_STALL = 24;
export const MAX_PHOTO_BYTES = 90 * 1024;
const JPEG = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/;

/** :returns: the photo as a Buffer if it is a real, small JPEG data URL; otherwise null. */
export function readPhoto(dataUrl) {
  const m = JPEG.exec(String(dataUrl || '')); if (!m) return null;
  const buf = Buffer.from(m[1], 'base64');
  if (buf.length < 200 || buf.length > MAX_PHOTO_BYTES) return null;
  if (!(buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff)) return null; // JPEG signature
  return buf;
}

const EMOJI = [[/tomato/i, '🍅'], [/egg/i, '🥚'], [/corn/i, '🌽'], [/spinach|lettuce|kale|greens|cabbage/i, '🥬'], [/potato/i, '🥔'], [/onion/i, '🧅'], [/strawberr/i, '🍓'], [/rice|grain|wheat|flour|maize/i, '🌾'],
  [/salmon|cod|fish|tuna|tilapia|catfish/i, '🐟'], [/prawn|shrimp|crab|lobster/i, '🦐'], [/milk/i, '🥛'], [/cheese|butter/i, '🧀'], [/bread|loaf/i, '🍞'], [/apple/i, '🍎'], [/banana|plantain/i, '🍌'], [/orange|lemon|lime/i, '🍊'],
  [/pepper|chilli|chili/i, '🌶️'], [/carrot/i, '🥕'], [/bean|pea|lentil/i, '🫘'], [/chicken|feed|poultry/i, '🐔'], [/beef|meat|pork|goat/i, '🥩'], [/fertili|compost|manure|npk/i, '🌱'], [/seedling|seed/i, '🌱'], [/drip|irrigation|hose|tape/i, '💧'], [/oil/i, '🫒'], [/sugar|salt|spice/i, '🧂']];
const emojiFor = (name, category) => (EMOJI.find(([re]) => re.test(name)) || [0, category === 'supplies' ? '🧰' : '🥗'])[1];
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/**
 * Turn stored photos into files. :param items: items whose `images` are data URLs.
 * :returns: {items: copies whose `images` are paths like img/<item>-1.jpg, files: {path: Buffer}}.
 * Sample stalls have no real photos, so each sample item gets a small illustration instead.
 */
export function photoFiles(items, sample) {
  const files = {};
  const out = items.map((it) => {
    const copy = { ...it }; const paths = [];
    for (const d of (Array.isArray(it.images) ? it.images : []).slice(0, MAX_PHOTOS_PER_ITEM)) {
      if (typeof d === 'string' && d.startsWith('img/')) continue; // already a path: nothing to write
      const buf = readPhoto(d); if (!buf) continue;
      const path = 'img/' + String(it.id).replace(/[^a-z0-9-]/gi, '') + '-' + (paths.length + 1) + '.jpg'; files[path] = buf; paths.push(path);
    }
    if (!paths.length && sample) {
      const path = 'img/' + String(it.id).replace(/[^a-z0-9-]/gi, '') + '.svg';
      files[path] = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" rx="14" fill="#f4efe3"/><text x="60" y="80" font-size="64" text-anchor="middle" font-family="Noto Color Emoji,Apple Color Emoji,Segoe UI Emoji,sans-serif">' + emojiFor(it.name, it.category) + '</text><title>' + esc(it.name) + ' (sample illustration)</title></svg>');
      paths.push(path);
    }
    copy.images = paths.length ? paths : undefined; return copy;
  });
  return { items: out, files };
}
