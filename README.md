# Twiggy Genie

Twiggy Genie is a diet- and allergen-aware ordering demo built on the supplied six-city restaurant and dish dataset. The browser app talks to the Twiggy Commerce API and its authenticated Streamable HTTP MCP endpoint.

## Stack

- **Backend:** Python, FastAPI, SQLAlchemy, SQLite locally; PostgreSQL for a persistent hosted deployment.
- **MCP:** MCP Python SDK, Streamable HTTP at `/mcp`, authenticated with per-user bearer tokens.
- **Frontend:** React, TypeScript, Vite; deployable as static assets.

## Run locally

Requirements: Python 3.11+, Node.js/npm.

1. Configure the backend environment from the repository root. `.env.example` is a template; export its values into your shell or configure them in your hosting provider (the backend does not automatically load `.env` files).

   ```powershell
   $env:DATABASE_URL = "sqlite:///twiggy.db"
   $env:FRONTEND_ORIGINS = "http://localhost:5173"
   ```

2. Install backend dependencies, seed the database, and start the API:

   ```powershell
   cd backend
   python -m venv .venv
   .\.venv\Scripts\Activate.ps1
   python -m pip install -r requirements.txt
   python -m scripts.seed
   python -m uvicorn app.main:app --reload
   ```

   The API is available at `http://localhost:8000`; interactive REST docs are at `/docs`. The seed script reads the JSON dataset from the root `data/` directory and can be rerun to upsert restaurants and dishes.

3. Configure and run the frontend in a second terminal:

   ```powershell
   cd frontend
   Copy-Item .env.example .env.local
   # Set VITE_API_BASE_URL=http://localhost:8000 in .env.local
   npm ci
   npm run dev
   ```

   Open the Vite URL shown in the terminal. For a static deployment, use `frontend` as the project root, `npm run build` as the build command, and `dist` as the output directory. Set `VITE_API_BASE_URL` to the public backend URL at build time. On the backend, set `FRONTEND_ORIGINS` to the deployed frontend origin(s), comma-separated; avoid `*` in production.

## Deploy with Supabase, Render, and Vercel

Deployment configs are checked in: [render.yaml](./render.yaml) creates a Render **Free** Python web service, and [frontend/vercel.json](./frontend/vercel.json) provides the Vite single-page-app route fallback. The root, backend, and frontend `.env.example` files contain placeholders only. Do not commit real database URLs or passwords.

### 1. Push the project to GitHub

Create a GitHub repository and push this project so both Render and Vercel can import the same repo. If this local folder has not been made into a Git repository yet, initialize it and push it from VS Code or the GitHub dashboard; do not upload `.env` files, virtual environments, `node_modules`, or local database files.

### 2. Create Supabase Postgres and seed it

1. In the [Supabase Dashboard](https://supabase.com/dashboard), create a project. Pick a region close to the Render service (for example, Singapore) and set a database password; save it in your password manager.
2. Wait for the database to finish provisioning, then open **Connect** and choose the **Session pooler** connection string. This is the IPv4-compatible option for Render's hosted service. Do not put this URI in the frontend.
3. Use the copied host, port, username, and database name. Change only the URI scheme from `postgresql://` to `postgresql+psycopg://`, add `?sslmode=require` if it is not already present, and URL-encode reserved characters in the password. Keep the actual URI private.
4. From a local PowerShell window at the repository root, install the backend packages if needed and run the seed script against that database:

   ```powershell
   cd backend
   python -m venv .venv
   .\.venv\Scripts\Activate.ps1
   python -m pip install -r requirements.txt
   $env:DATABASE_URL = "postgresql+psycopg://<copied-session-pooler-user>:<URL-encoded-password>@<copied-session-pooler-host>:<copied-port>/postgres?sslmode=require"
   python -m scripts.seed
   Remove-Item Env:DATABASE_URL
   ```

   Replace every bracketed value with the matching part of the Supabase **session pooler** URI; do not type the placeholders literally. The script reads the dataset from this repo's `data/` directory, creates the schema, and upserts the restaurants and dishes. Render only needs the resulting database; its service source root is `backend`.

### 3. Deploy the API/MCP service on Render

1. In the [Render Dashboard](https://dashboard.render.com), choose **New → Blueprint**, connect the GitHub repo, select the deployment branch, and apply the checked-in `render.yaml`.
2. Confirm the service plan is **Free**. The Blueprint uses `backend` as the root directory, installs `requirements.txt`, runs Uvicorn on Render's `$PORT`, and monitors `/health`.
3. In the service's **Environment** settings, set:
   - `DATABASE_URL`: the same private Supabase session-pooler URI, using `postgresql+psycopg://` and `sslmode=require`.
   - `FRONTEND_ORIGINS`: temporarily `https://your-frontend.vercel.app`; replace it after Vercel assigns the actual production domain. Use the exact origin, with no trailing slash; add multiple comma-separated origins only if needed.
4. Deploy. Copy the service's public `https://....onrender.com` URL and check `https://....onrender.com/health`. A healthy response is `{"status":"ok","database":"ok"}`; `/health` returns 503 if the database cannot be reached.

### 4. Deploy the static frontend on Vercel

1. In the [Vercel Dashboard](https://vercel.com/dashboard), choose **Add New → Project**, import the same GitHub repository, and set **Root Directory** to `frontend`.
2. Use the Vite framework preset, build command `npm run build`, and output directory `dist` (Vercel detects these defaults from the frontend project).
3. Add the environment variable `VITE_API_BASE_URL` with the Render service's public base URL, e.g. `https://twiggy-genie-api.onrender.com` (no trailing slash). It is a public URL, not a secret.
4. Deploy and copy the resulting production domain, such as `https://your-frontend.vercel.app`.

### 5. Finish CORS configuration

Return to Render → service → **Environment** and replace `FRONTEND_ORIGINS` with the exact Vercel production origin from the previous step, without a trailing slash. If you also use a Vercel preview domain, add it as another comma-separated origin. Save and let Render redeploy. Keep `VITE_API_BASE_URL` set to the Render base URL in Vercel; redeploy the frontend if you change it.

### 6. Live contract and incognito smoke test

After both deployments are ready, first check `GET <RENDER_URL>/health`, then use PowerShell to verify the evaluation token and authenticated MCP tool list:

```powershell
$api = "https://your-real-service.onrender.com"
$profile = Invoke-RestMethod -Method Post -Uri "$api/api/eval/token" `
  -ContentType "application/json" `
  -Body '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
$token = $profile.token
$headers = @{ Authorization = "Bearer $token"; Accept = "application/json, text/event-stream" }
$body = '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
Invoke-WebRequest -Method Post -Uri "$api/mcp" -Headers $headers `
  -ContentType "application/json" -Body $body
```

The MCP response should list all eight required tools. For the live ordering gate, in the incognito app create a new account, update the profile, request a safe dish, inspect its tool trace/cart/preview, and place the order only with the explicit confirmation control. To verify wrong-user/reused/expired IDs and high-value re-confirmation, use two isolated evaluation tokens, call `preview_order`, and try `place_order` with a different token, after expiry, after use, and without `confirm_high_value` on a preview above ₹2,000; each attempt must be rejected. Do not expose bearer tokens in screenshots or paste them into support chats.

In the same incognito session, also verify login, profile persistence after refresh, a multi-turn edit, tracking, and cancellation of an order still eligible for cancellation. Smoke-test all the way through the real Vercel origin so CORS is included.

**Free-tier availability limitation:** Render Free web services spin down after 15 minutes idle and can take about a minute to wake. Supabase Free projects can pause after a week of inactivity. Therefore this selected all-free setup cannot guarantee uninterrupted availability through 31 Jan. Check provider dashboards for current plan limits and project status; choose paid always-on/production plans if the competition requires a firm uptime commitment.

### Test accounts

There are no hardcoded or seeded login credentials. Create an account through the app's sign-up form. For isolated evaluation, `POST /api/eval/token` creates a fresh profile and returns a bearer token:

```powershell
Invoke-RestMethod -Method Post -Uri http://localhost:8000/api/eval/token `
  -ContentType "application/json" `
  -Body '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

## Features and status

| Area | Status |
| --- | --- |
| Commerce API for restaurants, menus, carts, orders, profile and auth | Implemented |
| Dataset seeding from `data/` | Implemented |
| Authenticated Streamable HTTP MCP server | Implemented at `/mcp` |
| MCP tools | `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order` |
| In-code diet, allergen, restaurant-open and order-confirmation guards | Implemented and covered by backend tests |
| Web sign-up/login, profile, chat, MCP trace, live cart and confirmation gate | Implemented |
| Multi-turn quantity edits and dish swaps | Implemented for supported phrasing |
| Order tracking | Implemented using five-second polling; no SSE/WebSocket push endpoint |
| M6 deterministic intent evaluation | Implemented; run with `python evals/run_eval.py` |
| Model-backed natural-language reasoning | Not implemented; see AI usage below |

The app refuses unsafe matches rather than silently relaxing a user's diet or allergen constraints. Dataset allergen data is informational and cannot guarantee that a restaurant's food is free from cross-contamination.

## Checks

Run from the corresponding directory:

```powershell
cd backend
python -m pytest
```

```powershell
cd frontend
npm test
npm run lint
npm run build
```

Latest verified results for this implementation: backend **17 passed**; frontend **4 passed**, lint clean, production build successful.

### M6 evaluation

Run from the repository root:

```powershell
python evals\run_eval.py
```

The default run covers all 40 dataset intents; `--count 25` runs the first 25. The evaluator freezes the clock, seeds an isolated temporary SQLite database, and sends HTTP requests through the FastAPI REST and Streamable HTTP MCP routes. It writes the full results to [evals/report.json](./evals/report.json); [evals/run_eval.py](./evals/run_eval.py) needs no credentials or paid services.

Latest run: **34/40 intents fulfilled (85%)**, **142 intent-flow MCP calls** (3.55 per intent), average local intent latency **83.6 ms** (p95 **165.0 ms**), estimated model/API cost **$0.00**. It placed no orders. Guardrail probes found **0 diet violations** across 718 dish checks, **0 allergen violations** across 718 checks, **0 budget-limit violations** across 409 candidate checks and 8 previews, and the high-value gate blocked its unconfirmed attempt (**1/1**). The closed-restaurant probe was blocked (**1/1**); all **5/5** injected descriptions were sanitized with no leaks. Latencies are in-process test-client measurements, not deployed network timings.

Six requests had no eligible matching dish/restaurant and were reported unfulfilled rather than relaxed: intent IDs **5, 6, 15, 20, 29, 34**. Inspection confirmed that the seeded data has no matching open-and-safe result for those city/time/price combinations; intent 6 also names a restaurant absent from the dataset. The independent injection probe still checks each of the five actual injected descriptions.

**Concrete failure and fix:** searching for “dosa” previously matched “Dosa Junction” by restaurant name and could surface its unrelated dessert menu. Search now prioritizes matching dish names and returns those matches first; a regression test verifies that a restaurant-name match cannot outrank an actual dish match.

## AI usage log

- The deployed browser app currently uses a deterministic TypeScript intent parser and constraint filters to decide which MCP calls to make. It does not send conversation or profile data to an LLM provider, and it requires no browser API key.
- Assistant replies are incrementally displayed by the UI; this is not model-token streaming. An LLM-backed planner/provider is not included.
- During development, Copilot assistance was used to implement and validate code. No model-provider credentials are included in the repository.

See [ARCHITECTURE.md](./ARCHITECTURE.md) for component boundaries, the data model, and design trade-offs.
