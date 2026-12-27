# Twiggy Genie

Order food by chatting. Includes a Twiggy Commerce API, a remote Streamable HTTP MCP server at `/mcp`, and Genie — a web chat agent that uses the same MCP tools.

## Run it
Requires Node.js 22.9 or newer.
1. `npm install`
2. Copy `.env.example` to `.env` and fill in `LLM_BASE_URL`, `LLM_API_KEY`, and `LLM_MODEL` (any OpenAI-compatible endpoint with tool calling, e.g. Gemini, Groq, OpenRouter).
3. Put `restaurants.json`, `dishes.json`, and `intents.json` in `data/` (already extracted locally if using the dataset archive).
4. `npm run seed`
5. `npm start`, then open `http://localhost:3000`

Tests: `npm test` (runs unit tests + end-to-end `/api/eval/token` and `/mcp` Streamable HTTP integration tests).
Evals (server must be running with `.env` LLM config): `npm run evals`

## Get a test token (for MCP)
```bash
curl -X POST http://localhost:3000/api/eval/token \
  -H "content-type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```
This creates a fresh user with the given profile and returns `{"token": "..."}`.

Connect with **MCP Inspector**:
- Run `npx @modelcontextprotocol/inspector`
- Transport: `Streamable HTTP`
- URL: `http://localhost:3000/mcp`
- Header: `Authorization: Bearer <token>`

## Feature status
- **M1 Auth & Profile**: Sign up, log in, profile management (`GET/PUT /api/profile`) with diet (`veg`, `jain`, `eggetarian`, `nonveg`), allergens, city, default budget, and address.
- **M2 Commerce API**: Search with filters (cuisine, veg/diet, price, spice, rating, ETA = prep + travel), menus, carts, closed-restaurant blocking, and order lifecycle (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`).
- **M3 MCP Server**: Streamable HTTP at `/mcp` with per-user bearer auth and typed Zod schemas for `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, and `cancel_order`.
- **M4 Genie Agent**: Multi-turn natural-language ordering over `/mcp`, clarifying questions for ambiguous requests, cart preview and explicit `"yes"` confirmation before placing orders.
- **M5 Guardrails (in code)**: Diet & allergen enforcement on search/menu/add/preview/place, ₹2,000 double-confirmation guard, and prompt-injection mitigation (restaurant descriptions stripped, dish names sanitized).
- **M6 Evals**: `evals/run.js` evaluates intents from `data/intents.json` end-to-end (requires `LLM_API_KEY` in `.env`).
- **G1**: Streaming tool-call trace over SSE (`/api/chat`).
- **G2**: Past-order preference memory injected into Genie's context (`GET /api/orders`).
- **G3**: Live order tracking pushed over SSE (`GET /api/orders/:id/stream`) into both the tracker panel and chat log.

## Verification
- `npm run seed`: seeded 120 restaurants and 3,000 dishes from `data/`.
- `npm test`: 6/6 tests passing (`test/core.test.js` + `test/mcp.test.js`).
- `npm run evals`: pending live `LLM_API_KEY` configuration.
