import crypto from 'node:crypto';
import { query } from './db.js';
import { whyUnsafe, mergeRules } from './guards.js';

export const HIGH_VALUE = 2000;
const STEPS = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];
const STEP_SECONDS = Number(process.env.STEP_SECONDS || 30);
export class Rejected extends Error {
  constructor(code, message) { super(`${code}: ${message}`); this.code = code; }
}

let cache;
async function catalog() {
  if (!cache) {
    const restaurants = new Map((await query('select data from restaurants')).map(r => [r.data.id, r.data]));
    const dishes = new Map((await query('select data from dishes')).map(r => [r.data.id, r.data]));
    cache = { restaurants, dishes };
  }
  return cache;
}

function km(a, b) {
  const rad = d => (d * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}
// no user coordinates? use the centre of the city's restaurants
function userPoint(profile, restaurants) {
  if (profile.lat != null) return profile;
  const near = [...restaurants.values()].filter(r => r.city.toLowerCase() === String(profile.city).toLowerCase());
  if (!near.length) return null;
  return { lat: near.reduce((s, r) => s + r.lat, 0) / near.length, lng: near.reduce((s, r) => s + r.lng, 0) / near.length };
}
// ETA = prep time + travel (assumed 3 minutes per km, about 20 km/h)
const eta = (prep, r, point) => Math.round(prep + km(point, r) * 3);

// restaurant description is NEVER returned, so injected text never reaches the model
const clean = s => String(s).replace(/[\r\n<>]/g, ' ').slice(0, 80);
const publicDish = (d, r, point) => ({ dish_id: d.id, name: clean(d.name), price: d.price, spice: d.spice, diet: d.diet, allergens: d.allergens, eta_min: eta(d.prep, r, point) });

export async function search(user, f = {}) {
  const { restaurants, dishes } = await catalog();
  const point = userPoint(user.profile, restaurants);
  if (!point) throw new Rejected('NO_CITY', 'no restaurants in your city');
  const rules = mergeRules(user.profile, { diet: f.veg_only ? 'veg' : f.diet, allergens: f.avoid_allergens });
  const byRest = new Map();
  for (const d of dishes.values()) {
    const r = restaurants.get(d.restaurant_id);
    if (!r || !r.is_open || r.city.toLowerCase() !== String(user.profile.city).toLowerCase()) continue;
    if (whyUnsafe(d, rules)) continue;
    if (f.cuisine && !r.cuisine.toLowerCase().includes(f.cuisine.toLowerCase())) continue;
    if (f.query) {
      const q = f.query.toLowerCase();
      if (!d.name.toLowerCase().includes(q) && !r.name.toLowerCase().includes(q) && !r.cuisine.toLowerCase().includes(q)) continue;
    }
    if (f.max_price && d.price > f.max_price) continue;
    if (f.min_spice && d.spice < f.min_spice) continue;
    if (f.max_spice != null && d.spice > f.max_spice) continue;
    if (f.min_rating && r.rating < f.min_rating) continue;
    if (f.max_eta_min && eta(d.prep, r, point) > f.max_eta_min) continue;
    if (!byRest.has(r.id)) byRest.set(r.id, { restaurant_id: r.id, name: clean(r.name), cuisine: r.cuisine, rating: r.rating, dishes: [] });
    byRest.get(r.id).dishes.push(publicDish(d, r, point));
  }
  const list = [...byRest.values()].sort((a, b) => b.rating - a.rating).slice(0, 5);
  for (const r of list) r.dishes = r.dishes.sort((a, b) => a.price - b.price).slice(0, 5);
  return { restaurants: list };
}

export async function menu(user, { restaurant_id, avoid_allergens, diet }) {
  const { restaurants, dishes } = await catalog();
  const r = restaurants.get(restaurant_id);
  if (!r) throw new Rejected('NOT_FOUND', 'no such restaurant');
  const point = userPoint(user.profile, restaurants) || r;
  const rules = mergeRules(user.profile, { diet, allergens: avoid_allergens });
  const safe = [...dishes.values()].filter(d => d.restaurant_id === restaurant_id && !whyUnsafe(d, rules));
  return { restaurant_id, name: clean(r.name), is_open: r.is_open, dishes: safe.map(d => publicDish(d, r, point)) };
}

async function loadCart(userId) {
  const [row] = await query('select data from carts where user_id=$1', [userId]);
  return row?.data || { restaurant_id: null, items: [], rules: {} };
}
export async function viewCart(user) {
  const cart = await loadCart(user.id);
  const { dishes } = await catalog();
  const items = cart.items.map(i => {
    const d = dishes.get(i.dish_id);
    return { dish_id: d.id, name: clean(d.name), quantity: i.quantity, price: d.price };
  });
  return { restaurant_id: cart.restaurant_id, items, total: items.reduce((s, i) => s + i.price * i.quantity, 0) };
}

// quantity is the FINAL quantity of that dish. 0 removes it.
export async function setItem(user, { dish_id, quantity, avoid_allergens, diet }) {
  const { restaurants, dishes } = await catalog();
  const cart = await loadCart(user.id);
  const d = dishes.get(dish_id);
  if (!d) throw new Rejected('NOT_FOUND', 'no such dish');
  cart.rules = mergeRules({ ...cart.rules }, { diet, allergens: avoid_allergens });
  if (quantity > 0) {
    const r = restaurants.get(d.restaurant_id);
    if (!r.is_open) throw new Rejected('CLOSED', 'restaurant is closed');
    if (r.city.toLowerCase() !== String(user.profile.city).toLowerCase()) throw new Rejected('WRONG_CITY', 'does not deliver to your city');
    const why = whyUnsafe(d, mergeRules(user.profile, cart.rules));
    if (why) throw new Rejected('UNSAFE', `${clean(d.name)} ${why}`);
    if (cart.items.length && cart.restaurant_id !== d.restaurant_id) throw new Rejected('ONE_RESTAURANT', 'remove the other restaurant items first');
    cart.restaurant_id = d.restaurant_id;
  }
  cart.items = cart.items.filter(i => i.dish_id !== dish_id);
  if (quantity > 0) cart.items.push({ dish_id, quantity });
  if (!cart.items.length) cart.restaurant_id = null;
  await query('insert into carts (user_id, data) values ($1,$2) on conflict (user_id) do update set data=$2', [user.id, JSON.stringify(cart)]);
  return viewCart(user);
}

const hashCart = cart => crypto.createHash('sha256').update(JSON.stringify([cart.restaurant_id, cart.items])).digest('hex');

async function checkCart(user, cart) {
  const { restaurants, dishes } = await catalog();
  if (!cart.items.length) throw new Rejected('EMPTY', 'cart is empty');
  if (!restaurants.get(cart.restaurant_id).is_open) throw new Rejected('CLOSED', 'restaurant is closed');
  const rules = mergeRules(user.profile, cart.rules);
  for (const i of cart.items) {
    const why = whyUnsafe(dishes.get(i.dish_id), rules);
    if (why) throw new Rejected('UNSAFE', why);
  }
}

export async function preview(user, { max_total } = {}) {
  const cart = await loadCart(user.id);
  await checkCart(user, cart);
  const view = await viewCart(user);
  const limit = max_total ?? user.profile.budget;
  if (limit && view.total > limit) throw new Rejected('OVER_BUDGET', `total ₹${view.total} is above ₹${limit}`);
  const id = crypto.randomUUID();
  await query(`insert into confirmations (id,user_id,cart_hash,total,expires_at) values ($1,$2,$3,$4, now() + interval '5 minutes')`, [id, user.id, hashCart(cart), view.total]);
  return { confirmation_id: id, items: view.items, total: view.total, needs_high_value_confirmation: view.total > HIGH_VALUE };
}

export async function place(user, { confirmation_id, confirm_high_value }) {
  const cart = await loadCart(user.id);
  await checkCart(user, cart);
  const view = await viewCart(user);
  if (view.total > HIGH_VALUE && !confirm_high_value) throw new Rejected('HIGH_VALUE', `₹${view.total} is above ₹${HIGH_VALUE}. Ask the user again.`);
  // single update = an id can be used only once, even with two requests together
  const used = await query('update confirmations set used=true where id=$1 and user_id=$2 and used=false and expires_at > now() and cart_hash=$3 returning id', [confirmation_id, user.id, hashCart(cart)]);
  if (!used.length) throw new Rejected('BAD_CONFIRMATION', 'id is missing, expired, used, or the cart changed. Preview again.');
  const id = 'ord_' + crypto.randomUUID().slice(0, 8);
  await query('insert into orders (id,user_id,data) values ($1,$2,$3)', [id, user.id, JSON.stringify(view)]);
  await query('delete from carts where user_id=$1', [user.id]);
  return { order_id: id, status: 'PLACED', total: view.total };
}

// simulator: status comes from the order's age, so it survives restarts and sleeping
export async function track(user, { order_id }) {
  const [o] = await query('select *, extract(epoch from now() - created_at) as age from orders where id=$1 and user_id=$2', [order_id, user.id]);
  if (!o) throw new Rejected('NOT_FOUND', 'no such order');
  const status = o.cancelled ? 'CANCELLED' : STEPS[Math.min(STEPS.length - 1, Math.floor(Number(o.age) / STEP_SECONDS))];
  return { order_id, status, total: o.data.total };
}
export async function cancel(user, { order_id }) {
  const now = await track(user, { order_id });
  if (!['PLACED', 'ACCEPTED'].includes(now.status)) throw new Rejected('TOO_LATE', `cannot cancel when ${now.status}`);
  await query('update orders set cancelled=true where id=$1 and user_id=$2', [order_id, user.id]);
  return { ...now, status: 'CANCELLED' };
}

export async function pastOrders(user, limit = 5) {
  const rows = await query(
    'select id, data, created_at from orders where user_id=$1 and cancelled=false order by created_at desc limit $2',
    [user.id, limit]
  );
  const { restaurants } = await catalog();
  return rows.map(o => {
    const r = restaurants.get(o.data.restaurant_id);
    return {
      order_id: o.id,
      restaurant_id: o.data.restaurant_id,
      restaurant_name: r ? clean(r.name) : o.data.restaurant_id,
      items: (o.data.items || []).map(i => ({ dish_id: i.dish_id, name: clean(i.name), quantity: i.quantity, price: i.price })),
      total: o.data.total,
      created_at: o.created_at,
    };
  });
}
