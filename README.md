# Twiggy Genie

Live app: https://twiggy-genie-ruby-gamma.vercel.app

Order food by chatting, in Twiggy's own web app or from any assistant that speaks MCP.

- **Commerce API:** accounts, search, menus, carts, orders and an order-status simulator.
- **MCP server** at `/mcp`: eight tools over Streamable HTTP, one bearer token per user.
- **Genie:** a web chat that uses those same tools, with a tool trace, a live cart and live order tracking.

Allergens, diet, closed restaurants, the ₹2,000 rule and order confirmation are enforced in code. [ARCHITECTURE.md](ARCHITECTURE.md) explains how and why.

Built with Next.js, TypeScript, PostgreSQL (Drizzle), the official MCP SDK and the Vercel AI SDK.

## Run it locally

Needs Node 22 or newer. No database server is required: without `DATABASE_URL`, an embedded Postgres in `.data/` is used.

```bash
npm install
cp .env.example .env      # add GEMINI_API_KEY or GROQ_API_KEY
npm run db:setup          # creates tables, loads the dataset and the demo accounts
npm run dev               # http://localhost:3000
```

The API and the MCP server work without an LLM key. Only the chat needs one.

The dataset is in `data/`, unchanged from [twiggy_genie_v1.zip](https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip). To refresh it, replace the three JSON files and run `npm run db:setup` again. That is safe to repeat and keeps users and orders. With the embedded database, stop the app first.

### Test logins

The password for all three is `twiggy-demo`.

| Email | Diet | Allergens | City |
|---|---|---|---|
| `veg@twiggy.test` | veg | peanut | Bengaluru |
| `jain@twiggy.test` | jain | none | Mumbai |
| `nonveg@twiggy.test` | nonveg | shellfish | Hyderabad |

## Get a test token

```bash
curl -X POST http://localhost:3000/api/eval/token \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanuts"],"city":"Bengaluru","budget":500}'
# {"token":"twg_..."}
```

Each call creates a new user. Diet is `veg`, `jain`, `eggetarian` or `nonveg`. Cities are Bengaluru, Mumbai, Delhi, Hyderabad, Chennai and Pune. The token works at once for `/mcp` and for the REST API.

## Connect an MCP client

**MCP Inspector**

```bash
npx @modelcontextprotocol/inspector --cli http://localhost:3000/mcp --transport http \
  --header "Authorization: Bearer twg_..." --method tools/list
```

**Claude Desktop**, in `claude_desktop_config.json`. "Use in Claude" in the web app creates this for your own account.

```json
{
  "mcpServers": {
    "twiggy": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://twiggy-genie-ruby-gamma.vercel.app/mcp", "--header", "Authorization:${TWIGGY_AUTH}"],
      "env": { "TWIGGY_AUTH": "Bearer twg_..." }
    }
  }
}
```

**Cursor**, in `.cursor/mcp.json`

```json
{ "mcpServers": { "twiggy": { "url": "https://twiggy-genie-ruby-gamma.vercel.app/mcp", "headers": { "Authorization": "Bearer twg_..." } } } }
```

| Tool | Input | Notes |
|---|---|---|
| `search_restaurants` | `query`, `cuisine`, `diet`, `max_price`, `min_rating`, `min_spice`, `max_spice`, `max_eta_minutes`, `include_closed`, `limit` | All optional. Uses the user's city, diet and allergens. |
| `get_menu` | `restaurant_id` | Marks dishes this user cannot order, and why. |
| `add_to_cart` | `dish_id`, `quantity`, `mode`, `restaurant_id`, `replace_cart` | `mode: "set"` changes a quantity; 0 removes the dish. |
| `view_cart` | none | |
| `preview_order` | none | Returns a `confirmation_id`, valid for 10 minutes. |
| `place_order` | `confirmation_id`, `confirm_high_value` | The flag is needed above ₹2,000. |
| `track_order` | `order_id` | Defaults to the latest order. |
| `cancel_order` | `order_id` | Until preparation starts. |

A refusal has `isError: true` and a JSON body such as `{"error":{"code":"ALLERGEN_VIOLATION","message":"...","details":{...}}}`. Other codes include `DIET_VIOLATION`, `RESTAURANT_CLOSED`, `OUT_OF_DELIVERY_AREA`, `DIFFERENT_RESTAURANT`, `INVALID_CONFIRMATION`, `CONFIRMATION_EXPIRED`, `CONFIRMATION_USED`, `CART_CHANGED` and `HIGH_VALUE_CONFIRMATION_REQUIRED`.

## REST API

Authenticate with the login cookie or `Authorization: Bearer`.

| Route | Purpose |
|---|---|
| `POST /api/auth/signup`, `/login`, `/logout` | Accounts |
| `GET`, `PATCH /api/me` | Profile and usual orders |
| `POST /api/me/token` | Personal MCP token |
| `GET /api/restaurants` | Search, with the same filters as the tool |
| `GET /api/restaurants/:id/menu` | Menu |
| `GET`, `POST`, `DELETE /api/cart` | View, change, empty |
| `POST /api/orders/preview`, `POST /api/orders` | Preview, then place |
| `GET /api/orders`, `GET /api/orders/:id`, `POST /api/orders/:id/cancel` | History, tracking, cancelling |
| `GET /api/events` | Live cart and orders (SSE) |
| `POST /api/chat` | Genie |
| `GET /api/health` | Seed counts and configured models |

## Tests

```bash
npm test              # guardrails, confirmation flow, MCP over HTTP, auth, agent consent, dataset
npm run typecheck
TEST_DATABASE_URL=postgres://... npm test    # the same tests on a real Postgres server
```

## Eval results

Run on 26 Dec 2026 with gemini-3.5-flash-lite, on all 40 sample intents.

| Metric | Result |
|---|---|
| Task success | 39/40 (98%) |
| Constraint violations | 0 |
| Tool calls per task | 4.0 |
| Turns per task | 1.7 |
| Latency per turn, median / p95 | 7.5 s / 20.4 s |
| Estimated cost | $0.3498 total, $0.00874 per task |

Failed case: #4 "something nice". Genie did not ask a clarifying question first.

To run the evals again (needs an LLM key):

```bash
npm run build && npm start     # in one terminal
npm run eval                   # in another: all 40 intents
```

On a free LLM tier, set `EVAL_PAUSE_MS=15000` to stay under the per-minute limit. [evals/README.md](evals/README.md) describes how cases are judged.

## Deploy on Vercel

1. Import the repository and set **Root Directory** to `apps/web`.
2. Add a Neon Postgres database and set `DATABASE_URL` to its connection string.
3. Add `GEMINI_API_KEY`, and optionally `GEMINI_MODEL` and `GROQ_API_KEY` (a fallback for rate limits).
4. Deploy. The build creates the tables and loads the dataset.
5. Check that `/api/health` shows 120 restaurants, 3,000 dishes and your models.

## Feature status

| | Feature | Status |
|---|---|---|
| M1 | Sign up, log in, profile, per-user isolation | Done, tested |
| M2 | Search filters, ETA, menus, carts, order lifecycle, closed restaurants | Done, tested |
| M3 | MCP server with typed schemas and confirmation flow | Done, tested, checked with MCP Inspector and `mcp-remote` |
| M4 | Genie agent | Done. Tested with scripted models and live with gemini-3.5-flash-lite |
| M5 | Guardrails in code | Done, tested |
| M6 | Eval script | Done. 39/40 passed, results above |
| G1 | Streaming replies and collapsible tool trace | Done |
| G2 | "Your usual from ...?" | Done |
| G3 | Live tracking in the chat (SSE) | Done |
| Bonus | Hinglish, voice in and out, time-of-day suggestions | Built. Voice needs a browser with speech recognition, such as Chrome |

Known limits:

- Travel time is measured from the city centre, because addresses are not geocoded.
- `is_open` alone decides whether a restaurant takes orders. `open_hours` is shown but not enforced.
- Restaurants deliver only within their own city.
- The chat history is lost on reload. The cart and orders are not.

## AI usage log

| Date | Tool | Used for |
|---|---|---|
| 26 Dec 2026 | Claude Opus 5.6 (Claude Code) | Architecture, application code, tests, eval script and documentation, from the author's requirements |
| 26 Dec 2026 | Gemini (gemini-3.5-flash-lite) | The model behind Genie's chat, and the eval run |
| 27 Dec 2026 | Claude Opus 5.6 | README updates |
