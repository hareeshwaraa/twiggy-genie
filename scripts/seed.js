import fs from 'node:fs';
import { query, close } from '../src/db.js';
import { allergen } from '../src/guards.js';

// CHECK THE DATASET README. If a field has another name, add it to these lists.
const F = {
  rid: ['id', 'restaurant_id'], did: ['id', 'dish_id'], dishRest: ['restaurant_id', 'restaurantId'],
  name: ['name'], city: ['city', 'location.city'], cuisine: ['cuisine', 'cuisines'], rating: ['rating'],
  lat: ['lat', 'latitude', 'location.lat'], lng: ['lng', 'lon', 'longitude', 'location.lng'],
  open: ['is_open', 'isOpen', 'open'], price: ['price', 'price_inr'], prep: ['prep_minutes', 'prep_time', 'prep_time_min', 'prepTime'],
  diet: ['veg_type', 'diet', 'veg', 'is_veg', 'food_type'], jain: ['jain', 'jain_friendly', 'is_jain'],
  spice: ['spice', 'spice_level'], allergens: ['allergens'],
};
function pick(obj, field, required = true) {
  for (const path of F[field]) {
    const v = path.split('.').reduce((o, k) => o?.[k], obj);
    if (v !== undefined && v !== null) return v;
  }
  if (required) throw new Error(`Field "${field}" not found. Keys in record: ${Object.keys(obj)}. Edit F in scripts/seed.js`);
}
const list = v => (Array.isArray(v) ? v : String(v).split(/[,;|]/)).map(s => String(s).trim()).filter(s => s && s.toLowerCase() !== 'none');
const truthy = v => v === true || ['true', 'yes', '1'].includes(String(v).toLowerCase());
function diet(v) {
  if (v === true) return 'veg';
  const s = String(v).toLowerCase().replace(/[^a-z]/g, '');
  if (['veg', 'vegetarian', 'true', 'yes'].includes(s)) return 'veg';
  if (s.startsWith('egg')) return 'egg';
  return 'nonveg'; // unknown is treated as non-veg (fail safe)
}
const read = name => {
  const j = JSON.parse(fs.readFileSync(`${process.env.DATA_DIR || 'data'}/${name}.json`, 'utf8'));
  return Array.isArray(j) ? j : j[name];
};

const restaurants = read('restaurants').map(r => ({
  id: String(pick(r, 'rid')), name: pick(r, 'name'), city: pick(r, 'city'), cuisine: list(pick(r, 'cuisine')).join(', '),
  rating: Number(pick(r, 'rating')), lat: Number(pick(r, 'lat')), lng: Number(pick(r, 'lng')),
  is_open: pick(r, 'open', false) === undefined ? true : truthy(pick(r, 'open', false)),
}));
const dishes = read('dishes').map(d => {
  const allergens = list(pick(d, 'allergens')).map(allergen);
  let kind = diet(pick(d, 'diet'));
  if (kind === 'veg' && allergens.includes('egg')) kind = 'egg';
  return {
    id: String(pick(d, 'did')), restaurant_id: String(pick(d, 'dishRest')), name: pick(d, 'name'),
    price: Number(pick(d, 'price')), prep: Number(pick(d, 'prep')), diet: kind, jain: truthy(pick(d, 'jain')),
    spice: Number(pick(d, 'spice')) || 0, allergens,
  };
});
for (const x of [...restaurants, ...dishes]) for (const [k, v] of Object.entries(x)) if (Number.isNaN(v)) throw new Error(`${x.id}: ${k} is not a number. Convert it in seed.js`);

async function insert(table, cols, rows) {
  for (let i = 0; i < rows.length; i += 200) {
    const chunk = rows.slice(i, i + 200);
    const values = chunk.map((_, n) => `(${cols.map((_, c) => `$${n * cols.length + c + 1}`)})`);
    await query(`insert into ${table} (${cols}) values ${values} on conflict (id) do update set data = excluded.data`, chunk.flat());
  }
}
await insert('restaurants', ['id', 'data'], restaurants.map(r => [r.id, JSON.stringify(r)]));
await insert('dishes', ['id', 'restaurant_id', 'data'], dishes.map(d => [d.id, d.restaurant_id, JSON.stringify(d)]));
console.log(`seeded ${restaurants.length} restaurants, ${dishes.length} dishes`);
console.log('CHECK these by eye:', restaurants[0], dishes.slice(0, 3));
await close();
