import { test } from 'node:test';
import assert from 'node:assert';
process.env.PGLITE_DIR = 'memory://';
delete process.env.DATABASE_URL;
const { query, close } = await import('../src/db.js');
const shop = await import('../src/commerce.js');
const { createUser } = await import('../src/auth.js');
const { rulesFromText } = await import('../src/guards.js');

const r = { id: 'r1', name: 'Test', city: 'Chennai', cuisine: 'South Indian', rating: 4.5, lat: 13, lng: 80, is_open: true };
const dish = (id, extra) => ({ id, restaurant_id: 'r1', name: id, price: 100, prep: 10, diet: 'veg', jain: false, spice: 2, allergens: [], ...extra });
await query('insert into restaurants values ($1,$2)', ['r1', JSON.stringify(r)]);
for (const d of [dish('ok'), dish('nutty', { allergens: ['peanut'] }), dish('chicken', { diet: 'nonveg' }), dish('feast', { price: 2500 })])
  await query('insert into dishes values ($1,$2,$3)', [d.id, 'r1', JSON.stringify(d)]);
await createUser('a@test.local', null, { diet: 'veg', allergens: ['peanuts'], city: 'Chennai', budget: 500 });
const [user] = await query('select id, profile from users');

test('allergen and diet are blocked', async () => {
  await assert.rejects(shop.setItem(user, { dish_id: 'nutty', quantity: 1 }), /UNSAFE/);
  await assert.rejects(shop.setItem(user, { dish_id: 'chicken', quantity: 1 }), /UNSAFE/);
});
test('confirmation id is needed, single use, and dies when cart changes', async () => {
  await shop.setItem(user, { dish_id: 'ok', quantity: 1 });
  await assert.rejects(shop.place(user, { confirmation_id: 'made-up' }), /BAD_CONFIRMATION/);
  const old = await shop.preview(user);
  await shop.setItem(user, { dish_id: 'ok', quantity: 2 });
  await assert.rejects(shop.place(user, { confirmation_id: old.confirmation_id }), /BAD_CONFIRMATION/);
  const p = await shop.preview(user);
  assert.equal((await shop.place(user, { confirmation_id: p.confirmation_id })).status, 'PLACED');
  await shop.setItem(user, { dish_id: 'ok', quantity: 2 });
  await assert.rejects(shop.place(user, { confirmation_id: p.confirmation_id }), /BAD_CONFIRMATION/);
});
test('expired id fails', async () => {
  const p = await shop.preview(user);
  await query('update confirmations set expires_at = now() - interval \'1 second\'');
  await assert.rejects(shop.place(user, { confirmation_id: p.confirmation_id }), /BAD_CONFIRMATION/);
});
test('budget and high value', async () => {
  await shop.setItem(user, { dish_id: 'ok', quantity: 0 });
  await shop.setItem(user, { dish_id: 'feast', quantity: 1 });
  await assert.rejects(shop.preview(user), /OVER_BUDGET/);
  const p = await shop.preview(user, { max_total: 3000 });
  await assert.rejects(shop.place(user, { confirmation_id: p.confirmation_id }), /HIGH_VALUE/);
});
test('limits are read from user text', () => {
  const x = rulesFromText("something spicy under ₹300 in 30 minutes, no peanuts, I'm vegetarian");
  assert.deepEqual(x, { allergens: ['peanut'], budget: 300, diet: 'veg' });
});
test.after(close);
