import { test } from 'node:test';
import assert from 'node:assert';
import { spawn } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const PORT = 3199;
const BASE = `http://127.0.0.1:${PORT}`;
let proc;

async function waitHealth() {
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`${BASE}/health`);
      if (r.ok) return;
    } catch {}
    await new Promise(ok => setTimeout(ok, 250));
  }
  throw new Error('server did not start');
}

test.before(async () => {
  proc = spawn(process.execPath, ['src/server.js'], {
    env: { ...process.env, PORT: String(PORT), STEP_SECONDS: '30' },
    stdio: 'ignore',
  });
  await waitHealth();
});

test.after(() => {
  if (proc) proc.kill();
});

test('eval token + MCP /mcp end-to-end contract', async () => {
  const tokRes = await fetch(`${BASE}/api/eval/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 }),
  });
  assert.equal(tokRes.status, 200);
  const { token } = await tokRes.json();
  assert.ok(token);

  const client = new Client({ name: 'test-client', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), {
    requestInit: { headers: { authorization: `Bearer ${token}` } },
  }));

  try {
    const { tools } = await client.listTools();
    const names = tools.map(t => t.name).sort();
    assert.deepEqual(names, [
      'add_to_cart',
      'cancel_order',
      'get_menu',
      'place_order',
      'preview_order',
      'search_restaurants',
      'track_order',
      'view_cart',
    ]);

    const search = await client.callTool({ name: 'search_restaurants', arguments: { max_price: 400, min_spice: 3 } });
    assert.equal(search.isError, undefined);
    assert.ok(search.structuredContent.restaurants.length > 0);
    for (const r of search.structuredContent.restaurants) {
      assert.equal(r.description, undefined);
      for (const d of r.dishes) {
        assert.equal(d.diet, 'veg');
        assert.ok(!d.allergens.includes('peanut'));
      }
    }

    const menu = await client.callTool({ name: 'get_menu', arguments: { restaurant_id: 'R001' } });
    assert.equal(menu.structuredContent.restaurant_id, 'R001');

    const unsafe = await client.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0002', quantity: 1 } });
    assert.equal(unsafe.isError, true);
    assert.match(unsafe.content[0].text, /UNSAFE/);

    const added = await client.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0001', quantity: 1 } });
    assert.equal(added.structuredContent.total, 343);

    const badPlace = await client.callTool({ name: 'place_order', arguments: { confirmation_id: 'fake-id' } });
    assert.equal(badPlace.isError, true);
    assert.match(badPlace.content[0].text, /BAD_CONFIRMATION/);

    const preview = await client.callTool({ name: 'preview_order', arguments: {} });
    assert.ok(preview.structuredContent.confirmation_id);
    assert.equal(preview.structuredContent.total, 343);

    const placed = await client.callTool({ name: 'place_order', arguments: { confirmation_id: preview.structuredContent.confirmation_id } });
    assert.equal(placed.structuredContent.status, 'PLACED');
    const orderId = placed.structuredContent.order_id;

    const tracked = await client.callTool({ name: 'track_order', arguments: { order_id: orderId } });
    assert.equal(tracked.structuredContent.status, 'PLACED');

    const cancelled = await client.callTool({ name: 'cancel_order', arguments: { order_id: orderId } });
    assert.equal(cancelled.structuredContent.status, 'CANCELLED');

    // Per-user isolation: another user cannot track user 1's order
    const tok2Res = await fetch(`${BASE}/api/eval/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: 500 }),
    });
    const { token: token2 } = await tok2Res.json();
    const order2Res = await fetch(`${BASE}/api/orders/${orderId}`, {
      headers: { authorization: `Bearer ${token2}` },
    });
    assert.equal(order2Res.status, 409);
  } finally {
    await client.close();
  }
});
