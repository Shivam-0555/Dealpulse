# SalesPilot-AI

SalesPilot-AI is an end-to-end CRM for lead management, customer management, WhatsApp conversations, lead scoring, and AI-powered sales intelligence.

## Requirements

- Node.js 20.19.0 or newer (or 22.12.0 or newer)
- MongoDB 7 or newer, or MongoDB Atlas
- Optional: OpenAI-compatible API credentials
- Optional: Kipps.AI credentials
- Optional: WhatsApp Cloud API credentials

## Local setup

1. Install MongoDB and start it on an available port.
2. Install backend dependencies:

   ```powers
   cd D:\SalesPilot-AI\backend
   npm install
   Copy-Item .env.example .env
   ```

3. Set at least `MONGO_URI` and `JWT_SECRET` in `backend/.env`.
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

The frontend runs on `http://127.0.0.1:3000` and proxies `/api` to `http://127.0.0.1:5000`.

## Backend environment

| Variable | Purpose |
| --- | --- |
| `MONGO_URI` | MongoDB or MongoDB Atlas connection URI |
| `JWT_SECRET` | Required secret used to sign authenticated sessions |
| `JWT_EXPIRES_IN` | Session lifetime, for example `8h` |
| `CORS_ORIGINS` | Comma-separated allowed frontend origins |
| `API_KEY` | Optional legacy/shared API key; JWT is used when this is unset |
| `AI_PROVIDER` | `heuristic`, `openai`, or `kipps` |
| `OPENAI_API_KEY` | OpenAI API key for real AI analysis |
| `OPENAI_API_URL` | OpenAI-compatible chat completions endpoint |
| `OPENAI_MODEL` | Model name, default `gpt-4o-mini` |
| `KIPPS_API_KEY` | Kipps.AI API key |
| `KIPPS_BASE_URL` | Kipps.AI base URL |
| `KIPPS_SCORE_URL` | Optional direct lead-score endpoint |
| `WHATSAPP_WEBHOOK_VERIFY_TOKEN` | Meta webhook verification token |
| `WHATSAPP_APP_SECRET` | Optional HMAC webhook signature secret |
| `WHATSAPP_API_URL` | WhatsApp-compatible outgoing message endpoint |
| `WHATSAPP_API_TOKEN` | Outgoing WhatsApp API bearer token |

Do not commit `.env` or `.env.local`. The application returns provider configuration errors rather than fabricated AI or WhatsApp responses.

## Test commands

```powers
cd D:\SalesPilot-AI\backend
$env:MONGO_URI='mongodb://127.0.0.1:27018/salespilot_test'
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
2. Set the build-time variable `VITE_API_BASE_URL` to the Render service origin, with no trailing slash or `/api` suffix (for example, `https://salespilot-api.onrender.com`).
3. Redeploy after setting or changing the variable. The frontend calls `${VITE_API_BASE_URL}/api/...`; local development leaves this variable empty and uses the Vite `/api` proxy.
4. The frontend contains no credentials. Do not set `VITE_API_KEY` for production; it would be public in the built JavaScript. User login uses the backend-issued JWT.

### External integrations

- The default `AI_PROVIDER=heuristic` uses explainable local scoring, not a hosted AI model. For OpenAI, set `AI_PROVIDER=openai` and `OPENAI_API_KEY`; for Kipps, set `AI_PROVIDER=kipps`, `KIPPS_API_KEY`, and `KIPPS_SCORE_URL`.
- WhatsApp requires a configured incoming webhook and outbound provider endpoint/token. Set `WHATSAPP_WEBHOOK_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET` (recommended), `WHATSAPP_API_URL`, and `WHATSAPP_API_TOKEN` as applicable to the provider.
- Register `https://<render-service-host>/api/whatsapp/webhook` with the external WhatsApp provider. Confirm inbound delivery and outbound messaging with real provider credentials before claiming those integrations are live.
- No deployment or external credential setup is performed by this repository.
