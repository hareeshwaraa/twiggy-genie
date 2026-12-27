import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import * as shop from './commerce.js';

const diet = z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).optional();
const avoid = z.array(z.string()).optional();
const Dish = z.object({ dish_id: z.string(), name: z.string(), price: z.number(), spice: z.number(), diet: z.string(), allergens: z.array(z.string()), eta_min: z.number() });
const Item = z.object({ dish_id: z.string(), name: z.string(), quantity: z.number(), price: z.number() });
const Cart = { restaurant_id: z.string().nullable(), items: z.array(Item), total: z.number() };
const Order = { order_id: z.string(), status: z.string(), total: z.number() };

const TOOLS = {
  search_restaurants: ['Find open restaurants and safe dishes in the user city',
    { query: z.string().optional(), cuisine: z.string().optional(), veg_only: z.boolean().optional(), diet, avoid_allergens: avoid, max_price: z.number().optional(), min_spice: z.number().optional(), max_spice: z.number().optional(), min_rating: z.number().optional(), max_eta_min: z.number().optional() },
    { restaurants: z.array(z.object({ restaurant_id: z.string(), name: z.string(), cuisine: z.string(), rating: z.number(), dishes: z.array(Dish) })) }, shop.search],
  get_menu: ['Menu of one restaurant, unsafe dishes removed', { restaurant_id: z.string(), avoid_allergens: avoid, diet },
    { restaurant_id: z.string(), name: z.string(), is_open: z.boolean(), dishes: z.array(Dish) }, shop.menu],
  add_to_cart: ['Set the final quantity of a dish (0 removes it)', { dish_id: z.string(), quantity: z.number().int().min(0).max(50), avoid_allergens: avoid, diet }, Cart, shop.setItem],
  view_cart: ['Show the cart', {}, Cart, shop.viewCart],
  preview_order: ['Check the cart and get a confirmation id (valid 5 minutes). Show the user before ordering.', { max_total: z.number().optional() },
    { confirmation_id: z.string(), items: z.array(Item), total: z.number(), needs_high_value_confirmation: z.boolean() }, shop.preview],
  place_order: ['Place the order. Only after the user says yes to the preview.', { confirmation_id: z.string(), confirm_high_value: z.boolean().optional() }, Order, shop.place],
  track_order: ['Current order status', { order_id: z.string() }, Order, shop.track],
  cancel_order: ['Cancel an order that is not yet being prepared', { order_id: z.string() }, Order, shop.cancel],
};

export async function handleMcp(req, res) {
  const server = new McpServer({ name: 'twiggy', version: '1.0.0' });
  for (const [name, [description, inputSchema, outputSchema, fn]] of Object.entries(TOOLS)) {
    server.registerTool(name, { description, inputSchema, outputSchema }, async args => {
      try {
        const out = await fn(req.user, args); // user comes from the token, never from arguments
        return { content: [{ type: 'text', text: JSON.stringify(out) }], structuredContent: out };
      } catch (e) {
        if (!(e instanceof shop.Rejected)) console.error(e);
        return { isError: true, content: [{ type: 'text', text: e instanceof shop.Rejected ? e.message : 'server error' }] };
      }
    });
  }
  // stateless: new transport for every request
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on('close', () => { transport.close(); server.close(); });
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
}
