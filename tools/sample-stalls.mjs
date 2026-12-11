// The clearly labelled SAMPLE sellers of the demo harvest market. No real businesses, no real contact details.
export const DEMO_NOW = '2026-12-12T09:00:00Z'; // a Saturday morning
const ago = (hours) => new Date(Date.parse(DEMO_NOW) - hours * 3600e3).toISOString();


const fresh = (extra = {}) => ({ stock_checked_at: ago(3), price_checked_at: ago(3), ...extra });

export const STALLS = [
  {
    slug: 'green-valley-farm', dir: 'stall-green-valley-farm', symbolic: 'stall_green_valley_farm',
    spec: { slug: 'green-valley-farm', offers: 'vine tomatoes, sweet corn, spinach and free-range eggs', color: '#1c6b3c', name: 'Green Valley Farm', role: 'farm', sample: true, currency: 'USD',
      description: 'Sample farm: vine tomatoes, sweet corn, spinach and free-range eggs, sold by the kilo or in bulk.',
      profile: { category: 'Vegetable and egg farm', location: 'Willow Creek valley', hours: 'Packing 6am to noon, Monday to Saturday', delivery: 'Truck delivery for 100 kg and over, pickup below that', payment: 'Bank transfer or cash on pickup' } },
    items: [
      { id: 'vine-tomatoes', name: 'Vine tomatoes', aliases: ['tomatoes', 'tomato'], unit: 'kg', price: 2.4, min_order: 5, tiers: [{ min_qty: 50, price: 2.0 }, { min_qty: 200, price: 1.7 }], qty: 1800, harvested_at: ago(20), ...fresh() },
      { id: 'sweet-corn', name: 'Sweet corn', aliases: ['corn'], unit: 'dozen', price: 5.5, min_order: 1, qty: 120, harvested_at: ago(22), ...fresh() },
      { id: 'spinach', name: 'Baby spinach', aliases: ['spinach'], unit: 'kg', price: 6, min_order: 2, qty: 40, harvested_at: ago(14), ...fresh() },
      { id: 'free-range-eggs', name: 'Free-range eggs', aliases: ['eggs', 'egg'], unit: 'dozen', price: 4.2, min_order: 1, tiers: [{ min_qty: 30, price: 3.6 }], qty: 300, ...fresh() },
      { id: 'rice-bag', name: 'Rice, 50 kg bag', aliases: ['rice', 'bag of rice'], unit: 'bag', pack_size: { amount: 50, unit: 'kg' }, price: 31, min_order: 20, tiers: [{ min_qty: 200, price: 29 }], qty: 900, ...fresh() },
    ],
    checkin: ago(3),
  },
  {
    slug: 'sunrise-orchard', dir: 'stall-sunrise-orchard', symbolic: 'stall_sunrise_orchard',
    spec: { slug: 'sunrise-orchard', offers: 'potatoes, onions, tomatoes and strawberries', color: '#1c6b3c', name: 'Sunrise Orchard and Fields', role: 'farm', sample: true, currency: 'USD',
      description: 'Sample farm: potatoes, onions, hothouse tomatoes and strawberries.',
      profile: { category: 'Orchard and field crops', location: 'Sunrise Ridge', hours: 'Open 7am to 4pm daily', delivery: 'Pickup, or truck delivery over 200 kg', payment: 'Bank transfer' } },
    items: [
      { id: 'potatoes', name: 'Potatoes', aliases: ['potato'], unit: 'kg', price: 1.1, min_order: 10, tiers: [{ min_qty: 100, price: 0.9 }], qty: 5000, harvested_at: ago(60), ...fresh({ stock_checked_at: ago(6), price_checked_at: ago(6) }) },
      { id: 'onions', name: 'Brown onions', aliases: ['onions', 'onion'], unit: 'kg', price: 1.3, min_order: 10, qty: 3000, ...fresh({ stock_checked_at: ago(6), price_checked_at: ago(6) }) },
      { id: 'hothouse-tomatoes', name: 'Hothouse tomatoes', aliases: ['tomatoes', 'tomato'], unit: 'kg', price: 2.1, min_order: 20, tiers: [{ min_qty: 200, price: 1.6 }], qty: 400, harvested_at: ago(70), stock_checked_at: ago(52), price_checked_at: ago(9 * 24) },
      { id: 'strawberries', name: 'Strawberries', aliases: ['strawberry'], unit: 'kg', price: 7.5, min_order: 1, qty: 60, harvested_at: ago(10), ...fresh({ stock_checked_at: ago(6), price_checked_at: ago(6) }) },
    ],
    checkin: ago(6),
  },
  {
    slug: 'blue-harbor-fish', dir: 'stall-blue-harbor-fish', symbolic: 'stall_blue_harbor_fish',
    spec: { slug: 'blue-harbor-fish', offers: 'each day\'s catch of fish and shellfish', color: '#1d5f9c', name: 'Blue Harbor Fish', role: 'fishery', sample: true, currency: 'USD', freshness: { stock_hours: 12, price_days: 2 },
      description: "Sample fishery: today's catch, filleted to order.",
      profile: { category: 'Day-boat fish', location: 'Harbor Street dock', hours: 'Landing at 5am, selling until sold out', delivery: 'Pickup at the dock, ice provided', payment: 'Cash or card at the dock' } },
    items: [
      { id: 'salmon', name: 'Salmon fillet', aliases: ['salmon'], unit: 'kg', price: 22, min_order: 0.5, qty: 18, harvested_at: ago(5), stock_checked_at: ago(2), price_checked_at: ago(2) },
      { id: 'prawns', name: 'Prawns', aliases: ['prawn', 'shrimp'], unit: 'kg', price: 28, in_stock: false, qty: 0, harvested_at: ago(5), stock_checked_at: ago(2), price_checked_at: ago(2) },
      { id: 'cod', name: 'Cod fillet', aliases: ['cod'], unit: 'kg', price: 16, min_order: 0.5, qty: 25, harvested_at: ago(5), stock_checked_at: ago(2), price_checked_at: ago(2) },
    ],
    checkin: ago(2),
  },
  {
    slug: 'agrisupply-coop', dir: 'stall-agrisupply-coop', symbolic: 'stall_agrisupply_coop',
    spec: { slug: 'agrisupply-coop', offers: 'fertilizer, feed, seedlings and irrigation supplies for farms', color: '#8a5a2b', name: 'AgriSupply Co-op', role: 'input_supplier', sample: true, currency: 'USD', freshness: { stock_hours: 48, price_days: 14 },
      description: 'Sample co-op: fertilizer, feed, seedlings and irrigation supplies for farms.',
      profile: { category: 'Seeds, feed, fertilizer and equipment', location: 'Co-op yard, Route 9', hours: 'Yard open 7am to 5pm, Monday to Saturday', delivery: 'Farm delivery on orders over 20 bags', payment: 'Account, transfer or cash' } },
    items: [
      { id: 'npk-fertilizer', name: 'NPK fertilizer 50 kg bag', aliases: ['fertilizer', 'fertiliser', 'npk'], category: 'supplies', unit: 'bag', price: 38, min_order: 1, tiers: [{ min_qty: 20, price: 34 }, { min_qty: 100, price: 31 }], qty: 400, ...fresh({ stock_checked_at: ago(8), price_checked_at: ago(8) }) },
      { id: 'layer-feed', name: 'Layer feed 25 kg bag', aliases: ['layer feed', 'chicken feed', 'feed'], category: 'supplies', unit: 'bag', price: 17.5, min_order: 1, tiers: [{ min_qty: 40, price: 15.5 }], qty: 220, ...fresh({ stock_checked_at: ago(8), price_checked_at: ago(8) }) },
      { id: 'tomato-seedlings', name: 'Tomato seedling tray of 72', aliases: ['tomato seedlings', 'seedlings'], category: 'supplies', unit: 'tray', price: 14, min_order: 1, qty: 90, ...fresh({ stock_checked_at: ago(8), price_checked_at: ago(8) }) },
      { id: 'drip-tape', name: 'Drip tape roll 500 m', aliases: ['drip tape', 'irrigation'], category: 'supplies', unit: 'roll', price: 65, min_order: 1, qty: 12, ...fresh({ stock_checked_at: ago(8), price_checked_at: ago(8) }) },
      { id: 'compost', name: 'Organic compost 1 ton', aliases: ['compost'], category: 'supplies', unit: 'ton', price: 90, in_stock: false, qty: 0, ...fresh({ stock_checked_at: ago(8), price_checked_at: ago(8) }) },
    ],
    checkin: ago(8),
  },
  {
    slug: 'metro-fresh-wholesale', dir: 'stall-metro-fresh-wholesale', symbolic: 'stall_metro_fresh_wholesale',
    spec: { slug: 'metro-fresh-wholesale', offers: 'crates and sacks of fresh produce and eggs for shops and kitchens', color: '#44566b', name: 'Metro Fresh Wholesale', role: 'wholesaler', sample: true, currency: 'USD',
      description: 'Sample wholesaler: crates and sacks for shops, restaurants and manufacturers. Buys from local farms.',
      profile: { category: 'Fresh produce wholesale', location: 'Central produce hall, bay 14', hours: 'Trading 4am to 11am, Monday to Saturday', delivery: 'Scheduled routes to shops, next morning', payment: 'Account or transfer' } },
    suppliers: ['green-valley-farm', 'sunrise-orchard'],
    items: [
      { id: 'tomato-crate', name: 'Tomatoes, 20 kg crate', aliases: ['tomatoes', 'tomato'], unit: 'crate', pack_size: { amount: 20, unit: 'kg' }, price: 52, min_order: 2, tiers: [{ min_qty: 10, price: 48 }, { min_qty: 40, price: 44 }], qty: 160, harvested_at: ago(24), ...fresh({ stock_checked_at: ago(4), price_checked_at: ago(4) }) },
      { id: 'onion-sack', name: 'Onions, 25 kg sack', aliases: ['onions', 'onion'], unit: 'sack', pack_size: { amount: 25, unit: 'kg' }, price: 30, min_order: 2, qty: 220, ...fresh({ stock_checked_at: ago(4), price_checked_at: ago(4) }) },
      { id: 'potato-sack', name: 'Potatoes, 25 kg sack', aliases: ['potatoes', 'potato'], unit: 'sack', pack_size: { amount: 25, unit: 'kg' }, price: 26, min_order: 2, tiers: [{ min_qty: 20, price: 23 }], qty: 300, ...fresh({ stock_checked_at: ago(4), price_checked_at: ago(4) }) },
      { id: 'egg-case', name: 'Eggs, case of 30 dozen', aliases: ['eggs', 'egg'], unit: 'case', pack_size: { amount: 30, unit: 'dozen' }, price: 118, min_order: 1, qty: 40, ...fresh({ stock_checked_at: ago(4), price_checked_at: ago(4) }) },
      { id: 'rice-bag', name: 'Rice, 50 kg bag', aliases: ['rice', 'bag of rice'], unit: 'bag', pack_size: { amount: 50, unit: 'kg' }, price: 38, min_order: 10, tiers: [{ min_qty: 100, price: 35 }, { min_qty: 300, price: 33 }], qty: 600, ...fresh({ stock_checked_at: ago(4), price_checked_at: ago(4) }) },
    ],
    checkin: ago(4),
  },
  {
    slug: 'corner-basket-grocer', dir: 'stall-corner-basket-grocer', symbolic: 'stall_corner_basket_grocer',
    spec: { slug: 'corner-basket-grocer', offers: 'everyday fresh food for households', color: '#c8372a', name: 'Corner Basket Grocer', role: 'retailer', sample: true, currency: 'USD',
      description: 'Sample neighbourhood grocer: everyday fresh food for households. Restocks from a wholesaler.',
      profile: { category: 'Neighbourhood grocer', location: 'Maple Street, next to the bus stop', hours: '8am to 8pm daily', delivery: 'Free delivery within 2 km over $25', payment: 'Card, cash or mobile pay' } },
    suppliers: ['metro-fresh-wholesale', 'coastline-seafood-wholesale'],
    items: [
      { id: 'rice', name: 'Rice, 5 kg bag', aliases: ['rice', 'bag of rice'], unit: 'bag', pack_size: { amount: 5, unit: 'kg' }, price: 6.5, min_order: 1, qty: 120, ...fresh({ stock_checked_at: ago(2), price_checked_at: ago(2) }) },
      { id: 'tomatoes', name: 'Tomatoes', aliases: ['tomato'], unit: 'kg', price: 3.6, min_order: 0.5, qty: 60, harvested_at: ago(26), ...fresh({ stock_checked_at: ago(2), price_checked_at: ago(2) }) },
      { id: 'eggs', name: 'Eggs', aliases: ['egg'], unit: 'dozen', price: 5.4, min_order: 1, qty: 40, ...fresh({ stock_checked_at: ago(2), price_checked_at: ago(2) }) },
      { id: 'potatoes', name: 'Potatoes', aliases: ['potato'], unit: 'kg', price: 1.9, min_order: 1, qty: 80, ...fresh({ stock_checked_at: ago(2), price_checked_at: ago(2) }) },
      { id: 'salmon', name: 'Salmon fillet', aliases: ['salmon'], unit: 'kg', price: 29, min_order: 0.3, qty: 6, harvested_at: ago(30), ...fresh({ stock_checked_at: ago(2), price_checked_at: ago(2) }) },
      { id: 'strawberries', name: 'Strawberries', aliases: ['strawberry'], unit: 'punnet', price: 4.5, min_order: 1, qty: 25, ...fresh({ stock_checked_at: ago(2), price_checked_at: ago(2) }) },
    ],
    checkin: ago(2),
  },
  {
    slug: 'coastline-seafood-wholesale', dir: 'stall-coastline-seafood-wholesale', symbolic: 'stall_coastline_seafood_wholesale',
    spec: { slug: 'coastline-seafood-wholesale', offers: 'boxes of fresh fish and shellfish for fishmongers, shops and kitchens', color: '#44566b', name: 'Coastline Seafood Wholesale', role: 'wholesaler', sample: true, currency: 'USD', freshness: { stock_hours: 12, price_days: 3 },
      description: 'Sample seafood wholesaler: sells fish by the box to shops and kitchens. Buys from day-boat fisheries.',
      profile: { category: 'Seafood wholesale', location: 'Fish market hall, unit 6', hours: 'Trading 4am to 10am, Tuesday to Saturday', delivery: 'Chilled routes to shops, same morning', payment: 'Account or transfer' } },
    suppliers: ['blue-harbor-fish'],
    items: [
      { id: 'salmon-box', name: 'Salmon fillet, 5 kg box', aliases: ['salmon'], unit: 'box', pack_size: { amount: 5, unit: 'kg' }, price: 95, min_order: 2, tiers: [{ min_qty: 10, price: 88 }], qty: 60, harvested_at: ago(14), stock_checked_at: ago(3), price_checked_at: ago(3) },
      { id: 'cod-box', name: 'Cod fillet, 5 kg box', aliases: ['cod'], unit: 'box', pack_size: { amount: 5, unit: 'kg' }, price: 70, min_order: 2, qty: 40, harvested_at: ago(14), stock_checked_at: ago(3), price_checked_at: ago(3) },
      { id: 'prawn-box', name: 'Prawns, 2 kg box', aliases: ['prawns', 'prawn', 'shrimp'], unit: 'box', pack_size: { amount: 2, unit: 'kg' }, price: 48, min_order: 2, in_stock: false, qty: 0, stock_checked_at: ago(3), price_checked_at: ago(3) },
    ],
    checkin: ago(3),
  },
  {
    slug: 'village-green-market', dir: 'stall-village-green-market', symbolic: 'stall_village_green_market',
    spec: { slug: 'village-green-market', offers: 'everyday fruit, vegetables and eggs for households', color: '#c8372a', name: 'Village Green Market', role: 'retailer', sample: true, currency: 'USD',
      description: 'Sample village shop: fruit, vegetables and eggs for households. Restocks from a wholesaler.',
      profile: { category: 'Village greengrocer', location: 'Church Lane, by the green', hours: '7am to 7pm, Monday to Saturday', delivery: 'Free delivery within 3 km over $20', payment: 'Card or cash' } },
    suppliers: ['metro-fresh-wholesale'],
    items: [
      { id: 'rice', name: 'Rice, 5 kg bag', aliases: ['rice', 'bag of rice'], unit: 'bag', pack_size: { amount: 5, unit: 'kg' }, price: 6.9, min_order: 1, qty: 80, stock_checked_at: ago(4), price_checked_at: ago(4) },
      { id: 'tomatoes', name: 'Tomatoes', aliases: ['tomato'], unit: 'kg', price: 3.9, min_order: 0.5, qty: 45, harvested_at: ago(30), stock_checked_at: ago(4), price_checked_at: ago(4) },
      { id: 'eggs', name: 'Eggs', aliases: ['egg'], unit: 'dozen', price: 5.1, min_order: 1, qty: 60, stock_checked_at: ago(4), price_checked_at: ago(4) },
      { id: 'potatoes', name: 'Potatoes', aliases: ['potato'], unit: 'kg', price: 1.7, min_order: 1, qty: 90, stock_checked_at: ago(4), price_checked_at: ago(4) },
      { id: 'onions', name: 'Brown onions', aliases: ['onions', 'onion'], unit: 'kg', price: 1.6, min_order: 1, qty: 70, stock_checked_at: ago(40), price_checked_at: ago(40) },
      { id: 'strawberries', name: 'Strawberries', aliases: ['strawberry'], unit: 'punnet', price: 4.2, min_order: 1, qty: 30, stock_checked_at: ago(4), price_checked_at: ago(4) },
    ],
    checkin: ago(4),
  },
];

// The distribution chain: who may buy from whom. A household can also buy from a wholesaler, but only by meeting
// its bulk minimum (enforced by each item's min_order). Producers sell only to wholesalers.
export const BUYER_ROLES = {
  home: ['retailer', 'wholesaler'],
  shop: ['wholesaler'],
  wholesaler: ['farm', 'fishery'],
  farm: ['input_supplier'],
};
