# Architecture

## System diagram

```mermaid
flowchart LR
    Browser["React + TypeScript web app"]
    API["FastAPI Commerce API"]
    MCP["Streamable HTTP MCP endpoint (/mcp)"]
    DB[("SQLite locally / PostgreSQL hosted")]
    Data["data/*.json"]

    Browser -->|"REST: auth, profile, approval"| API
    Browser -->|"Bearer token: tools/list + tools/call"| MCP
    MCP --> API
    API --> DB
    Data -->|"backend/scripts/seed.py"| DB
```

The static web app and backend are separate deployables. The browser uses the configured `VITE_API_BASE_URL`; the backend's `FRONTEND_ORIGINS` setting controls cross-origin access. MCP requests require the same per-user bearer token as the REST profile and cart flows.

Deployment manifests are in root [render.yaml](./render.yaml) (Render Free Python web service) and [frontend/vercel.json](./frontend/vercel.json) (SPA fallback). Supabase Postgres is seeded by running `python -m scripts.seed` locally with the Supabase session-pooler URI in `DATABASE_URL`; credentials never belong in the repository or browser bundle. `GET /health` runs a lightweight `SELECT 1` and reports database availability.

## Main request flows

### Discovery and cart

1. The browser parses the user request into explicit constraints such as budget, ETA, spice, diet, and request-only allergens.
2. It calls `search_restaurants` with server-supported filters and checks returned dishes against the parsed constraints. Query terms must match the dish name or cuisine, not merely the restaurant name.
3. Cart changes use `add_to_cart`; the app refreshes `view_cart` and requests a new `preview_order`.

### Order confirmation

1. `preview_order` creates a user-bound confirmation with the cart snapshot, total, expiry, and single-use state.
2. The user explicitly confirms in the UI. Web accounts also call the REST confirmation approval route; the app then calls `place_order` with the same confirmation ID.
3. Orders above ₹2,000 require an additional UI confirmation. The backend independently enforces high-value confirmation and never treats the client flag as a substitute for a valid preview.

### Tracking

The UI polls `track_order` every five seconds while an order is nonterminal. The backend currently does not expose server-sent events or WebSockets for order updates.

## Data model

```mermaid
erDiagram
    USER ||--o{ CART : owns
    USER ||--o{ ORDER : places
    RESTAURANT ||--o{ DISH : offers
    RESTAURANT ||--o{ CART : receives
    CART ||--o{ CART_ITEM : contains
    DISH ||--o{ CART_ITEM : selected
    CART ||--o{ CONFIRMATION : snapshots
    USER ||--o{ CONFIRMATION : owns
    CONFIRMATION ||--o| ORDER : authorizes
    RESTAURANT ||--o{ ORDER : fulfills
```

- **User:** optional email/password hash, hashed bearer token and expiry, channel, profile, delivery address, and coordinates.
- **Restaurant / Dish:** seeded catalogue records; dishes reference their restaurant and hold diet, allergen, spice, price, and rating attributes.
- **Cart / CartItem:** one active cart per user, with line quantities keyed by cart and dish.
- **Confirmation:** binds a user and cart to a cart hash and total; stores approval, expiry, high-value requirement, and use time.
- **Order:** stores the user, unique confirmation, restaurant, item snapshot, address, price, ETA, and placement time. Status is simulated from elapsed time and cancellation state.

## Guardrails and trust boundaries

- Dietary and allergen checks, open-restaurant checks, budget/high-value checks, confirmation ownership/expiry/reuse, and order ownership are enforced in backend code. Allergen names are normalized case-insensitively across common aliases before comparison.
- Jain filtering uses the dataset's `jain_friendly` safety label; the dataset does not provide ingredient-level data to independently infer onion, garlic, or root vegetables.
- Restaurant availability is checked against both its enabled flag and current local opening hours when adding items and again before order placement.
- Delivery ETA is the cart's maximum preparation time plus Haversine travel time at 20 km/h; missing delivery coordinates use the user's city-centre estimate.
- Free-form dataset descriptions are not trusted tool output; restaurant descriptions returned through MCP are rebuilt from safe catalogue fields.
- Client-side filtering improves matching but is not an authorization or safety boundary. The API and MCP handlers remain authoritative.
- Production deployments should use HTTPS, a persistent PostgreSQL database, and an exact frontend origin allowlist. The example `FRONTEND_ORIGINS=*` is for local convenience only.

## Trade-offs

- **SQLite for local simplicity, PostgreSQL for deployment:** the same SQLAlchemy models support both. SQLite is not suitable for reliable persistence on hosts with ephemeral filesystems.
- **Deterministic client-side planner:** avoids a model API key in a public static bundle and avoids sending user profiles to an external model. It is less flexible than an LLM and only handles supported intent patterns; adding model-backed planning should happen server-side with the same backend guardrails retained.
- **Polling instead of push:** simple and compatible with static hosting, at the cost of up to five seconds of status-update delay.
- **Bearer-token browser session:** tokens are stored client-side to survive refreshes. Use HTTPS, keep the app free of untrusted scripts, and log out on shared devices.

## Evaluation

`evals/run_eval.py` seeds a temporary SQLite database, freezes the business clock, and drives the REST and MCP HTTP routes through FastAPI's test client for the first 25–40 dataset intents. It also probes unsafe diet/allergen adds, a closed restaurant, an unconfirmed high-value order, and every prompt-injection description in the seed data. The JSON report records task outcomes, guardrail counts, tool-call latency, and a zero model cost; no API credentials are required.
