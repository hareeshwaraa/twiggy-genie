import express from 'express';
import crypto from 'node:crypto';
import { z } from 'zod';
import * as auth from './auth.js';
import * as shop from './commerce.js';
import { handleMcp } from './mcp.js';
import { chat } from './agent.js';

const app = express();
app.use(express.json({ limit: '50kb' }));
app.use(express.static('public'));
app.get('/health', (req, res) => res.send('ok'));

const Login = z.object({ email: z.email ? z.email() : z.string().email(), password: z.string().min(8) });
app.post('/api/signup', async (req, res) => {
  const { email, password } = Login.parse(req.body);
  res.json({ token: await auth.createUser(email, password, auth.Profile.parse(req.body.profile)) });
});
app.post('/api/login', async (req, res) => {
  const { email, password } = Login.parse(req.body);
  const token = await auth.login(email, password);
  token ? res.json({ token }) : res.status(401).json({ error: 'wrong email or password' });
});
app.post('/api/eval/token', async (req, res) => {
  const profile = auth.Profile.parse(req.body);
  res.json({ token: await auth.createUser(`eval-${crypto.randomUUID()}@test.local`, null, profile) });
});

app.post('/mcp', auth.requireUser, handleMcp);
app.all('/mcp', (req, res) => res.status(405).set('Allow', 'POST').end());

const api = express.Router();
api.use(auth.requireUser);
api.get('/profile', (req, res) => res.json(req.user.profile));
api.put('/profile', async (req, res) => { await auth.saveProfile(req.user, auth.Profile.parse(req.body)); res.json({ ok: true }); });
const num = z.coerce.number().optional();
const Search = z.object({ query: z.string().optional(), cuisine: z.string().optional(), veg_only: z.enum(['true', 'false']).transform(v => v === 'true').optional(), max_price: num, min_rating: num, max_eta_min: num });
api.get('/restaurants', async (req, res) => res.json(await shop.search(req.user, Search.parse(req.query))));
api.get('/restaurants/:id/menu', async (req, res) => res.json(await shop.menu(req.user, { restaurant_id: req.params.id })));
api.get('/cart', async (req, res) => res.json(await shop.viewCart(req.user)));
api.post('/cart', async (req, res) => res.json(await shop.setItem(req.user, z.object({ dish_id: z.string(), quantity: z.number().int().min(0).max(50) }).parse(req.body))));
api.post('/orders/preview', async (req, res) => res.json(await shop.preview(req.user)));
api.post('/orders', async (req, res) => res.json(await shop.place(req.user, z.object({ confirmation_id: z.string(), confirm_high_value: z.boolean().optional() }).parse(req.body))));
api.get('/orders', async (req, res) => res.json(await shop.pastOrders(req.user)));
api.get('/orders/:id', async (req, res) => res.json(await shop.track(req.user, { order_id: req.params.id })));
api.get('/orders/:id/stream', async (req, res) => {
  res.set({ 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
  res.flushHeaders();
  let last = null;
  let closed = false;
  req.on('close', () => { closed = true; });
  const push = async () => {
    if (closed) return;
    try {
      const state = await shop.track(req.user, { order_id: req.params.id });
      if (state.status !== last) {
        last = state.status;
        res.write(`data: ${JSON.stringify(state)}\n\n`);
      }
      if (state.status === 'DELIVERED' || state.status === 'CANCELLED') {
        res.end();
        return;
      }
      setTimeout(push, 2000);
    } catch (e) {
      res.write(`data: ${JSON.stringify({ error: e.message })}\n\n`);
      res.end();
    }
  };
  await push();
});
api.post('/orders/:id/cancel', async (req, res) => res.json(await shop.cancel(req.user, { order_id: req.params.id })));
api.post('/chat', async (req, res) => {
  const { message } = z.object({ message: z.string().min(1).max(500) }).parse(req.body);
  res.set({ 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  res.flushHeaders();
  const send = e => res.write(`data: ${JSON.stringify(e)}\n\n`);
  try { await chat(req.user, req.token, message, send); }
  catch (e) { console.error(e); send({ type: 'reply', text: 'Something went wrong. Please try again.' }); send({ type: 'error', message: e.message.slice(0, 100) }); }
  res.end();
});
app.use('/api', api);

app.use((err, req, res, next) => {
  if (err instanceof z.ZodError) return res.status(400).json({ error: err.issues });
  if (err instanceof shop.Rejected) return res.status(409).json({ error: err.message });
  if (err.code === '23505') return res.status(409).json({ error: 'email already registered' });
  console.error(err);
  res.status(500).json({ error: 'server error' });
});
app.listen(process.env.PORT || 3000, () => console.log('running on', process.env.PORT || 3000));
