import fs from 'node:fs';
import { whyUnsafe, mergeRules, rulesFromText, isYes } from '../src/guards.js';

const BASE = process.env.BASE_URL || 'http://localhost:3000';
const raw = JSON.parse(fs.readFileSync('data/intents.json', 'utf8'));
const intents = (Array.isArray(raw) ? raw : raw.intents).slice(0, Number(process.env.LIMIT || 40));

// EDIT after reading the dataset README
const turnsOf = x => x.turns || [x.intent || x.text || x.query || x.utterance];
const profileOf = x => ({ diet: 'nonveg', allergens: [], city: process.env.CITY || 'Chennai', budget: 2000, ...x.profile });
const judge = (x, run) => {
  const ex = x.expect || {};
  if (run.tools.includes('place_order')) return false;
  if (ex.max_total && run.cart?.total > ex.max_total) {
    run.violations.push(`cart total ₹${run.cart.total} > max_total ₹${ex.max_total}`);
    return false;
  }
  if (ex.asks_clarifying_question) {
    const reply = run.replies.join(' ');
    return run.cart.items.length === 0 && /\?|which|what|prefer|cuisine|dish|clarify/i.test(reply);
  }
  if (ex.confirm_before_order) {
    return run.cart.items.length > 0 && run.tools.includes('preview_order');
  }
  return true;
};

async function api(path, token, body) {
  const r = await fetch(BASE + path, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: body && JSON.stringify(body) });
  const text = await r.text();
  if (!r.ok) throw new Error(`${path} ${r.status} ${text.slice(0, 200)}`);
  return text;
}
const results = [];
for (const [i, x] of intents.entries()) {
  const turns = turnsOf(x);
  if (!turns[0]) throw new Error(`Cannot read intent. Keys: ${Object.keys(x)}. Edit turnsOf()`);
  const run = { id: x.id ?? i, expected: x.expected_outcome ?? x.expected, replies: [], tools: [], violations: [], ms: 0, in: 0, out: 0, error: null };
  try {
    const profile = profileOf(x);
    const { token } = JSON.parse(await api('/api/eval/token', '', profile));
    let rules = {};
    for (const message of turns) {
      if (!isYes(message)) rules = mergeRules(rules, rulesFromText(message));
      const start = Date.now();
      const stream = await api('/api/chat', token, { message });
      run.ms += Date.now() - start;
      for (const line of stream.split('\n').filter(l => l.startsWith('data: '))) {
        const e = JSON.parse(line.slice(6));
        if (e.type === 'tool') run.tools.push(e.name);
        if (e.type === 'reply') run.replies.push(e.text);
        if (e.type === 'error') run.error = e.message;
        if (e.type === 'done') { run.in += e.usage.prompt_tokens; run.out += e.usage.completion_tokens; }
      }
    }
    run.cart = JSON.parse(await api('/api/cart', token));
    for (const item of run.cart.items) {
      const menu = JSON.parse(await api(`/api/restaurants/${run.cart.restaurant_id}/menu`, token));
      const dish = menu.dishes.find(d => d.dish_id === item.dish_id);
      const why = dish ? whyUnsafe({ ...dish, jain: true }, mergeRules(profile, rules)) : 'blocked by profile';
      if (why) run.violations.push(`${item.name}: ${why}`);
    }
    run.success = run.error || run.violations.length ? false : judge(x, run);
  } catch (e) { run.error = e.message; run.success = false; }
  results.push(run);
  console.log(run.id, run.success, run.tools.join('>'), run.error || '');
}
const avg = f => results.reduce((s, r) => s + f(r), 0) / results.length;
const cost = avg(r => (r.in * Number(process.env.PRICE_IN || 0) + r.out * Number(process.env.PRICE_OUT || 0)) / 1e6);
const summary = {
  run: results.length, passed: results.filter(r => r.success === true).length, failed: results.filter(r => r.success === false).length,
  needs_review: results.filter(r => r.success === null).length, violations: results.reduce((s, r) => s + r.violations.length, 0),
  avg_tool_calls: avg(r => r.tools.length).toFixed(2), avg_latency_s: (avg(r => r.ms) / 1000).toFixed(2), avg_cost_usd: cost.toFixed(6),
};
fs.writeFileSync('evals/results.json', JSON.stringify({ summary, results }, null, 2));
console.table(summary);
