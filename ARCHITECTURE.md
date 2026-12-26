# Architecture

One Next.js deployment serves the REST API, the MCP server and the Genie web app. All three call the same functions in `packages/core`, so a rule written once holds on every path.

```mermaid
flowchart LR
  subgraph Clients
    UI[Genie web app]
    EXT[Claude Desktop, Cursor, MCP Inspector]
    EVAL[evals/run.ts]
  end
  subgraph App["apps/web (Next.js)"]
    CHAT["/api/chat<br/>Genie agent loop"]
    GATE["Consent gate"]
    REST["REST: /api/cart, /api/orders, ..."]
    SSE["/api/events (SSE)"]
    TOKEN["/api/eval/token"]
    MCPR["/mcp<br/>Streamable HTTP, bearer auth"]
  end
  MCP["packages/mcp<br/>8 tools, strict Zod schemas"]
  CORE["packages/core<br/>auth, search, guardrails, cart, orders, simulator"]
  DB[(PostgreSQL)]
  LLM[Gemini, then Groq, then OpenRouter]

  UI --> CHAT & REST
  SSE --> UI
  EVAL --> TOKEN & CHAT
  EXT --> MCPR --> MCP
  CHAT <--> LLM
  CHAT --> GATE -->|in-memory MCP client| MCP
  MCP --> CORE
  REST & SSE & TOKEN --> CORE
  CORE --> DB
```

| Folder | Contents |
|---|---|
| `packages/core` | Database schema, auth, search, guardrails, cart, orders, simulator, text sanitiser |
| `packages/mcp` | Tool schemas, MCP server, Streamable HTTP handler |
| `apps/web` | Next.js routes, Genie agent (`lib/genie`), interface |
| `scripts`, `evals`, `tests` | Seeding, eval runner, automated tests |

## Data model

```mermaid
erDiagram
  cities ||--o{ restaurants : has
  restaurants ||--o{ dishes : serves
  cities ||--o{ users : "delivers to"
  users ||--o{ tokens : "authenticates with"
  users ||--|| carts : owns
  carts ||--o{ cart_items : holds
  dishes ||--o{ cart_items : "is in"
  users ||--o{ confirmations : previews
  confirmations ||--o| orders : "becomes, at most once"
  orders ||--|{ order_items : snapshots
  orders ||--|{ order_events : "moves through"
```

- `carts` is keyed by `user_id`. There is no cart id to guess, leak or share. `version` goes up on every change.
- `confirmations` stores the cart version, a SHA-256 fingerprint of the cart, the expiry, and when it was invalidated or used.
- `orders.confirmation_id` is unique, so the database itself refuses a second order from one confirmation.
- `order_items` copies names and prices, so later menu edits do not rewrite history.
- `tokens` stores only SHA-256 hashes. Passwords use scrypt with a random salt.

## Why `confirmation_id` lives in code

A prompt is a request to a model. It can be ignored, misread, or argued with by text in a restaurant description, and it does not exist at all when the caller is someone else's MCP client. The database applies to every caller.

`preview_order` creates a random 192-bit id tied to one user and one exact cart. `place_order` locks the cart row and checks, in one transaction, that the id belongs to this user, is unused, is the latest, has not expired, and that the cart fingerprint (dishes, quantities, live prices, address) still matches. It then runs every guardrail again against current data, because a restaurant can close or a profile can change between preview and order.

**The limit of this design:** through `/mcp`, the server can prove that a preview happened, but not that a human saw it. An outside assistant could call `preview_order` and `place_order` back to back. In Genie we control the loop, so `lib/genie/consent.ts` closes that gap: the latest user message must be a plain yes, and the preview must come from an earlier turn. For other clients, `place_order` is marked `destructiveHint`, which lets them ask for approval.

## Guardrails

| Rule | Where | Behaviour |
|---|---|---|
| Allergens | `core/guardrails.ts` | Canonical names with synonyms (groundnut is peanut, milk is dairy, "nuts" covers both kinds). Unknown allergens are kept and matched literally. Dish names are checked too, in case a label is incomplete. |
| Diet | `core/guardrails.ts` | Uses the dish's food type and Jain flag, plus words in the name that contradict them. |
| Closed restaurant, other city, sold out | `core/cart.ts` | Refused when adding, previewing and placing. |
| Above ₹2,000 | `core/orders.ts` | `place_order` refuses until `confirm_high_value` is true. In Genie, code sets that flag only after a second yes in a later turn; the model's own value is ignored. |
| Prompt injection | `core/sanitize.ts` | See below. |

Search hides dishes the user cannot have, `get_menu` marks them, and `add_to_cart` refuses them.

### Prompt injection, in layers

1. **Remove.** Catalogue text is normalised (hidden characters and markup removed). Text that reads like instructions to an assistant is withheld entirely.
2. **Label.** What remains is wrapped as `{"trust": "untrusted", "text": ...}`, and the server and agent instructions say what that means.
3. **Contain.** If both fail, the guardrails and the confirmation flow still hold, because none of them read catalogue text. The worst outcome is a poor suggestion that the user can see and decline.

Layer 1 uses patterns, so a new phrasing can get past it. Layer 3 does not depend on recognising an attack.

## How Genie decides to ask or act

- **Act** when there is something to search on: a dish, a craving, a cuisine or a limit. Adding to a cart is easy to undo, so a sensible guess plus a visible preview is faster than a question.
- **Ask one question** when nothing can be searched ("order food") or when readings differ in a way the user would notice. Profile facts are never asked for again.
- **Always stop** before `place_order`. It is the one step that costs money, so code decides it and the model does not.

The first two are judgement and live in the prompt (`lib/genie/prompt.ts`). The third is a rule and lives in code.

## Other trade-offs

- **Stateless MCP.** Each request builds a server for the authenticated user and answers in JSON. Any instance can answer, and no session can outlive its token. The cost is no server-initiated messages, which these tools do not need.
- **Genie uses an in-memory MCP transport.** It runs the same server object, schemas and handlers as `/mcp` without a network hop to itself. External access is covered separately by tests that use the official HTTP client.
- **Order status comes from the clock.** The status is worked out from the time since the order was placed. A background loop advances orders on a long-running server, and reads do the same on serverless hosting, where nothing runs between requests. Both use one function.
- **SSE reads the database every two seconds.** It costs some queries, but it also shows changes made from Claude Desktop or another instance, which in-process events would miss. The stream stops while the tab is hidden.
- **Search filters in memory.** One city is a few hundred dishes, so SQL narrows by city, rating and opening state, and TypeScript does the rest with the same guardrail functions the cart uses. A much larger catalogue would need full-text search in Postgres.
- **ETA** is preparation time plus travel time: straight-line distance at 20 km/h from the city's centre, because profiles have a text address and no coordinates. For a cart, the slowest dish sets the preparation time.
- **No delivery fees or taxes.** The total is the sum of dish prices, so the ₹2,000 rule and budgets are easy to check.
- **`/api/eval/token` is open**, as the contract requires. It can only create new, empty users.
