# Architecture

```mermaid
flowchart LR
  B[Genie web page] -->|chat, SSE| A[Agent]
  A -->|tool calls| M[MCP /mcp]
  X[Claude Desktop / Cursor / Inspector] --> M
  A --> L[LLM]
  M --> C[Commerce logic + guards]
  R[REST API] --> C
  C --> D[(Postgres)]
```
Everything runs in one Node service.

## Data model
users(profile), tokens(hashed), restaurants, dishes, carts(one per user), confirmations(user, cart hash, total, expiry, used), orders.
Restaurants, dishes, carts and orders keep details in a jsonb column.

## Safety
- Diet and allergen check runs on add, preview and place.
- Restaurant descriptions are never sent to the model. Dish names are cut to 80 characters.
- The model does not get the place_order tool. Code calls it only after a plain "yes".
- Confirmation id: random, 5 minutes, single use, tied to the user and exact cart.
- Above Rs 2000 needs a second yes.

## Trade-offs
- jsonb instead of many columns: faster to build, weaker schema.
- Catalog is cached in memory, so restart after re-seeding.
- Chat history is in memory: lost on restart, works with one server only.
- External MCP clients: the server forces preview then place, but cannot prove a human said yes.
- ETA assumes 3 minutes per km from the city centre if the user has no coordinates.
- Order status is calculated from order age.
- Reading limits from chat uses simple patterns (English only). The profile is the reliable source.
- Placing an order is not one database transaction.
- No rate limiting on login or the eval token.
