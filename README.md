# Dealpulse

Dealpulse is an end-to-end CRM for lead management, customer management, WhatsApp conversations, lead scoring, and AI-powered sales intelligence.

Public link: https://dealpulse-ulkv.vercel.app/ (anyone can access it).

- Node.js 20.19.0 or newer (or 22.12.0 or newer)
- MongoDB 7 or newer, or MongoDB Atlas
- Optional: Ollama 0.40.23 with `qwen2.5:3b` for local model-generated analysis
- Optional: OpenAI-compatible API credentials
- Optional: Kipps.AI credentials
- Optional: Twilio WhatsApp Sandbox or existing WhatsApp provider credentials

## Local setup

1. Install MongoDB and start it on an available port.
2. Install backend dependencies:

   ```powers
   cd D:\SalesPilot-AI\backend
   npm install
   Copy-Item .env.example .env
   ```

3. Set at least `MONGO_URI` and `JWT_SECRET` in `backend/.env`.
   The backend `.env.example` selects local Ollama by default. To use it, ensure Ollama is running with `qwen2.5:3b` pulled and use:

   ```dotenv
   AI_PROVIDER=ollama
   OLLAMA_BASE_URL=http://localhost:11434
   OLLAMA_MODEL=qwen2.5:3b
   OLLAMA_TIMEOUT_MS=120000
   ```

   Ollama must be reachable from the backend host. `localhost` on a cloud deployment refers to that deployment container, not your development computer.
4. Start the backend:

   ```powers
   cd D:\SalesPilot-AI\backend
   npm start
   ```

5. Install frontend dependencies:

   ```powers
   cd D:\SalesPilot-AI\frontend
   npm install
   Copy-Item .env.example .env.local
   npm run dev
   ```

The frontend runs on `http://127.0.0.1:3000` and proxies `/api` to `http://127.0.0.1:5001`.

## Backend environment

| Variable | Purpose |
| --- | --- |
| `MONGO_URI` | MongoDB or MongoDB Atlas connection URI |
| `MONGO_TIMEOUT_MS` | MongoDB server selection timeout in milliseconds (default `10000`) |
| `MONGO_MAX_POOL_SIZE` | Maximum MongoDB connections per backend process (default `10`) |
| `JWT_SECRET` | Required secret used to sign authenticated sessions |
| `JWT_EXPIRES_IN` | Session lifetime, for example `8h` |
| `CORS_ORIGINS` | Required in production; comma-separated exact frontend origins |
| `TRUST_PROXY` | Express proxy trust setting; defaults to `1` in production |
| `REQUEST_BODY_LIMIT` | JSON request body limit (default `1mb`) |
| `RATE_LIMIT_ENABLED` | Set to `false` to disable the default in-process rate limiter |
| `RATE_LIMIT_WINDOW_MS` | Rate-limit window in milliseconds (default `900000`) |
| `RATE_LIMIT_MAX` | Maximum requests per window and process (default `300`) |
| `API_KEY` | Optional legacy server-to-server shared key; never put it in a frontend variable |
| `AI_PROVIDER` | `heuristic`, `openai`, `kipps`, or `ollama` |
| `AI_TIMEOUT_MS` | OpenAI request timeout in milliseconds (default `15000`) |
| `OPENAI_API_KEY` | OpenAI API key for real AI analysis |
| `OPENAI_API_URL` | OpenAI-compatible chat completions endpoint |
| `OPENAI_MODEL` | Model name, default `gpt-4o-mini` |
| `OLLAMA_BASE_URL` | Local/reachable Ollama server URL, default `http://localhost:11434` |
| `OLLAMA_MODEL` | Ollama model name, default `qwen2.5:3b` |
| `OLLAMA_TIMEOUT_MS` | Ollama request timeout in milliseconds (default `120000`) |
| `KIPPS_API_KEY` | Kipps.AI API key |
| `KIPPS_BASE_URL` | Kipps.AI base URL |
| `KIPPS_SCORE_URL` | Optional direct lead-score endpoint |
| `WHATSAPP_WEBHOOK_VERIFY_TOKEN` | Existing Meta/generic webhook verification token |
| `WHATSAPP_APP_SECRET` | Existing Meta webhook signature secret |
| `WHATSAPP_API_URL` | Existing outbound endpoint; for Meta, `https://graph.facebook.com/<SUPPORTED_VERSION>/<PHONE_NUMBER_ID>/messages` |
| `WHATSAPP_API_TOKEN` | Existing Meta/generic outbound API token |
| `WHATSAPP_PROVIDER` | `twilio`, `meta`, or `generic` |
| `WHATSAPP_TIMEOUT_MS` | Outbound provider timeout in milliseconds (default `10000`) |
| `TWILIO_ACCOUNT_SID` | Twilio Account SID (backend secret) |
| `TWILIO_AUTH_TOKEN` | Twilio Auth Token (backend secret; also verifies webhook signatures) |
| `TWILIO_WHATSAPP_NUMBER` | Sandbox sender, normally `whatsapp:+14155238886` |
| `TWILIO_WEBHOOK_URL` | Exact public URL for `POST /api/whatsapp/webhook`, used for Twilio signature validation and status callbacks |

Do not commit `.env` or `.env.local`. In production, the backend requires a `JWT_SECRET` of at least 32 characters and `CORS_ORIGINS`. Lead analysis returns a complete, explicitly labeled rule-based assessment when the selected AI provider is missing or unavailable; malformed provider responses remain errors. A local Ollama URL is rejected in production and uses that visible fallback. WhatsApp integration failures are returned as errors.

## Test commands

```powers
cd D:\SalesPilot-AI\backend
node --test tests/aiService.test.js
$env:MONGO_URI='mongodb://127.0.0.1:27018/dealpulse_test'
npm test

cd D:\SalesPilot-AI\frontend
npm run lint
npm run build
```

## Production deployment

### Vercel frontend and Express backend

Deploy these as **two Vercel projects** from the same repository:

| Project | Vercel Root Directory | Build/output |
| --- | --- | --- |
| Frontend | `frontend` | Build: `npm run build`; output: `dist` |
| Backend | `backend` | Express app in `app.js`; Vercel auto-detects the function |

1. Create a MongoDB Atlas database/user for this app. Use a least-privilege database user and configure Atlas Network Access to allow the backend's egress. Vercel egress IP availability depends on the plan; do not assume a fixed IP.
2. Create both Vercel projects and choose their production domains. In the backend project, add the required environment variables below, then deploy:
   - `NODE_ENV=production`
   - `MONGO_URI` with the Atlas URI (keep it in Vercel backend environment settings only)
   - `JWT_SECRET` with a randomly generated secret of at least 32 characters
   - `CORS_ORIGINS` with the exact frontend origin, including `https://` and no path; comma-separate any additional trusted frontend origins
3. Optionally set backend integrations and tuning variables in that same backend project. Set `AI_PROVIDER=heuristic` for the recommended production baseline; choose a hosted provider only when intentionally configured. Do not copy backend secrets into the frontend project.
4. In the frontend project, set `VITE_API_BASE_URL` to the backend's HTTPS origin, with no trailing slash and no `/api` suffix (for example, `https://dealpulse-api.vercel.app`). Redeploy the frontend after changing it. The client calls `${VITE_API_BASE_URL}/api/...`.
5. Check `https://<backend-domain>/api/health`; it should return HTTP 200 and `database: "connected"`. Then verify login, authenticated API requests, and browser CORS from the production frontend.

The backend's Express app is deployed as a single Vercel function, so Express handles both single- and multi-segment `/api/...` routes. A Vercel-only middleware connects to MongoDB before routing each request and reuses the process connection/pool where Vercel reuses the function instance. `backend/vercel.json` enables Fluid compute to improve instance reuse. `server.js` remains the local development entry point. The frontend `.env.example` leaves `VITE_API_BASE_URL` empty for the local Vite proxy; its production value is a public URL, not a secret. The frontend does not accept a shared API key; user API calls use JWTs.

The current backend has no file-upload or background-job implementation; application records are stored in MongoDB, not local disk. The built-in rate limiter uses per-process memory and is not a global Vercel-wide limit. Registration is public, and authenticated CRM records are not scoped to individual users or tenants; do not treat accounts as isolated workspaces without adding tenant-level authorization. Use a shared rate-limit store and durable object storage/queue if those features are added.

#### Required backend production variables

| Variable | Requirement |
| --- | --- |
| `NODE_ENV` | Set to `production` |
| `MONGO_URI` | Atlas connection URI |
| `JWT_SECRET` | Secret of at least 32 characters |
| `CORS_ORIGINS` | Exact deployed frontend origin(s) |

#### Optional backend variables and integrations

| Variable(s) | Use |
| --- | --- |
| `JWT_EXPIRES_IN`, `MONGO_TIMEOUT_MS`, `MONGO_MAX_POOL_SIZE`, `TRUST_PROXY`, `REQUEST_BODY_LIMIT`, `RATE_LIMIT_*` | Session, database, proxy, body-size, and in-process rate-limit tuning |
| `AI_PROVIDER` | Defaults to `heuristic`; select `heuristic`, `openai`, `kipps`, or `ollama` explicitly |
| `AI_TIMEOUT_MS`, `OPENAI_API_KEY`, `OPENAI_API_URL`, `OPENAI_MODEL` | OpenAI provider configuration |
| `OLLAMA_BASE_URL`, `OLLAMA_MODEL`, `OLLAMA_TIMEOUT_MS`, `OLLAMA_KEEP_ALIVE` | Ollama; production must use a remotely reachable URL, not localhost |
| `KIPPS_API_KEY`, `KIPPS_BASE_URL`, `KIPPS_SCORE_URL`, `KIPPS_TIMEOUT_MS` | Kipps.AI provider configuration |
| `WHATSAPP_PROVIDER`, `WHATSAPP_TIMEOUT_MS`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_API_URL`, `WHATSAPP_API_TOKEN` | Generic/Meta WhatsApp configuration |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_WHATSAPP_NUMBER`, `TWILIO_WEBHOOK_URL` | Twilio outbound messaging and signed callbacks |
| `API_KEY` | Legacy backend-only shared API key; leave unset when using frontend JWT authentication |

#### Required frontend production variable

| Variable | Requirement |
| --- | --- |
| `VITE_API_BASE_URL` | Backend origin, with no trailing slash or `/api` suffix |

### MongoDB Atlas and Render

1. Create an Atlas database user with a strong password and grant it access only to the application database. Configure Atlas Network Access for the Render service's outbound IPs where available on your plan; otherwise choose an Atlas network policy appropriate to your threat model.
2. In Render, create a web service from this repository using `render.yaml`. The blueprint generates `JWT_SECRET`; provide `MONGO_URI` and `CORS_ORIGINS` in Render's environment settings.
3. Use an Atlas connection string whose database name is dedicated to this app. Keep credentials only in Render's secret environment settings; never put the URI in source control or frontend variables.
4. Set `CORS_ORIGINS` to the exact HTTPS Vercel origin (comma-separated if multiple origins are needed). The API refuses production startup if this is missing.
5. Wait for `/api/health` to report both HTTP 200 and `database: "connected"` before connecting the frontend.

### Vercel frontend with a Render backend

1. Import the repository into Vercel and set the project root to `frontend`. Use `npm run build` as the build command and `dist` as the output directory.
2. Set the build-time variable `VITE_API_BASE_URL` to the Render service origin, with no trailing slash or `/api` suffix (for example, `https://dealpulse-api.onrender.com`).
3. Redeploy after setting or changing the variable. The frontend calls `${VITE_API_BASE_URL}/api/...`; local development leaves this variable empty and uses the Vite `/api` proxy.
4. The frontend contains no credentials. Do not set `VITE_API_KEY` for production; it would be public in the built JavaScript. User login uses the backend-issued JWT.

### External integrations

- The default application fallback is `heuristic`, which uses explainable local scoring and rule-based sales insights, not a hosted AI model. For local model-generated analysis, set `AI_PROVIDER=ollama`; requests to Ollama stay on the backend and use the configured model. For OpenAI, set `AI_PROVIDER=openai` and `OPENAI_API_KEY`. For Kipps, set `AI_PROVIDER=kipps`, `KIPPS_API_KEY`, and `KIPPS_SCORE_URL`; Kipps supplies the score while insights remain explicitly labeled rule-based.
- If Ollama, OpenAI, or Kipps is unconfigured or unavailable, lead analysis falls back to the local rule-based assessment and identifies the fallback in the response and UI. If Ollama omits weaknesses or risks, rule-based qualification gaps supplement those sections and the UI identifies the mixed source. Invalid model responses are returned as errors rather than silently replaced. AI-generated analyses include an executive summary, strengths, weaknesses, buying-intent indicators, risks, qualification reasoning, recommended actions, a suggested follow-up message, and a conversion strategy.
- For Meta WhatsApp Cloud API, create/configure a Meta app with the WhatsApp product, a WhatsApp Business phone number, and an access token with permission to send messages for that number. Set these backend-only variables:

  ```dotenv
  WHATSAPP_PROVIDER=meta
  WHATSAPP_API_URL=https://graph.facebook.com/<SUPPORTED_VERSION>/<PHONE_NUMBER_ID>/messages
  WHATSAPP_API_TOKEN=<META_ACCESS_TOKEN>
  WHATSAPP_WEBHOOK_VERIFY_TOKEN=<YOUR_RANDOM_WEBHOOK_VERIFY_TOKEN>
  WHATSAPP_APP_SECRET=<META_APP_SECRET>
  WHATSAPP_TIMEOUT_MS=10000
  ```

  Replace the API version and phone-number ID with the values supported by your Meta app. The verify token is a secret you choose and must match the value entered in Meta's webhook setup; the app secret comes from the Meta app. Keep all values in the backend deployment's secret environment, never in the frontend or source control. Configure the Meta webhook callback as `https://<backend-host>/api/whatsapp/webhook` and subscribe it to WhatsApp message events. The status UI reports whether configuration values are present; it does not test the provider network or credentials.
- To use the free Twilio WhatsApp Sandbox, select `WHATSAPP_PROVIDER=twilio` and set `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_WHATSAPP_NUMBER=whatsapp:+14155238886`, and `TWILIO_WEBHOOK_URL=https://<public-backend-host>/api/whatsapp/webhook` in the backend environment. `TWILIO_WEBHOOK_URL` must exactly match the externally accessible URL configured in Twilio; it is used to validate Twilio's `X-Twilio-Signature` and receive message-status callbacks. Keep the SID and token in backend secrets, never in source control or the frontend. The legacy `WHATSAPP_*` API and Meta webhook variables remain available when selecting `meta` or `generic`.
- In the Twilio Console, open **Messaging > Try it out > Send a WhatsApp message**, activate the Sandbox, then configure its **When a message comes in** URL as `TWILIO_WEBHOOK_URL` with method `POST`. From each test recipient's WhatsApp account, send the Sandbox join phrase shown in the Console. The recipient must have joined before sending is allowed. Check `/api/whatsapp/status` with backend API authentication; it reports configuration presence only and never returns secrets. Send a test through the existing authenticated `POST /api/whatsapp/send` endpoint using `to` as the joined recipient's E.164 phone number and `text` as the message. Incoming messages and delivery-status callbacks use the existing `/api/whatsapp/webhook` endpoint.
- The Send WhatsApp action records a message only after the configured provider accepts the request. Delivery/read/failure states are updated from provider webhook callbacks; an accepted request is not represented as delivered. Add CRM note is local-only and never calls the provider.
- Before treating inbound messaging or delivery tracking as operational, verify an inbound message and a delivery-status callback using the selected provider; use the Twilio Sandbox for Twilio testing.
- No deployment or external credential setup is performed by this repository.
