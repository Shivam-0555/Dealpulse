# Dealpulse

Dealpulse is an end-to-end CRM for lead management, customer management, WhatsApp conversations, lead scoring, and AI-powered sales intelligence.

Public link: https://cz0mfrxx-3000.inc1.devtunnels.ms/ (anyone can access it).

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
| `JWT_SECRET` | Required secret used to sign authenticated sessions |
| `JWT_EXPIRES_IN` | Session lifetime, for example `8h` |
| `CORS_ORIGINS` | Comma-separated allowed frontend origins |
| `API_KEY` | Optional legacy/shared API key; JWT is used when this is unset |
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

Do not commit `.env` or `.env.local`. Lead analysis returns a complete, explicitly labeled rule-based assessment when the selected AI provider is missing or unavailable; malformed provider responses remain errors. WhatsApp integration failures are returned as errors.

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

### MongoDB Atlas and Render

1. Create an Atlas database user with a strong password and grant it access only to the application database. Configure Atlas Network Access for the Render service's outbound IPs where available on your plan; otherwise choose an Atlas network policy appropriate to your threat model.
2. In Render, create a web service from this repository using `render.yaml`. The blueprint generates `JWT_SECRET`; provide `MONGO_URI` and `CORS_ORIGINS` in Render's environment settings.
3. Use an Atlas connection string whose database name is dedicated to this app. Keep credentials only in Render's secret environment settings; never put the URI in source control or frontend variables.
4. Set `CORS_ORIGINS` to the exact HTTPS Vercel origin (comma-separated if multiple origins are needed). The API refuses production startup if this is missing.
5. Wait for `/api/health` to report both HTTP 200 and `database: "connected"` before connecting the frontend.

### Vercel frontend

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
