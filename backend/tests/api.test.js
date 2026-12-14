const test = require("node:test");
const assert = require("node:assert/strict");
require("dotenv").config({ path: require("node:path").join(__dirname, "..", ".env") });

const mongoose = require("mongoose");
const connectDB = require("../config/db");
const app = require("../app");
const Lead = require("../models/Lead");
const Customer = require("../models/Customer");
const Conversation = require("../models/Conversation");

let server;
let baseUrl;
let dbAvailable = false;

test.before(async () => {
  process.env.NODE_ENV = "test";
  process.env.RATE_LIMIT_ENABLED = "false";
  process.env.AI_PROVIDER = "heuristic";
  try {
    await connectDB();
    dbAvailable = mongoose.connection.readyState === 1;
  } catch (error) {
    dbAvailable = false;
  }

  if (dbAvailable) {
    await Promise.all([
      Lead.deleteMany({ email: /@salespilot-test\.invalid$/ }),
      Customer.deleteMany({ phone: { $regex: "^\\+1555" } }),
    ]);
    await Conversation.deleteMany({});
  }
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  if (dbAvailable) {
    await Promise.all([
      Lead.deleteMany({ email: /@salespilot-test\.invalid$/ }),
      Customer.deleteMany({ phone: { $regex: "^\\+1555" } }),
      Conversation.deleteMany({}),
    ]);
  }
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  await mongoose.disconnect();
});

const http = async (path, options = {}) => {
  const response = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });
  const body = await response.json();
  return { status: response.status, body };
};

test("health, lead CRUD, scoring, qualification, search, and analytics work", async (t) => {
  if (!dbAvailable) {
    t.skip("MongoDB is unavailable in this environment");
    return;
  }

  const root = await http("/");
  assert.equal(root.status, 200);

  const health = await http("/api/health");
  assert.equal(health.status, 200);
  assert.equal(health.body.database, "connected");

  const created = await http("/api/leads", {
    method: "POST",
    body: JSON.stringify({
      name: "Test Lead",
      email: "lead@salespilot-test.invalid",
      phone: "+15550000001",
      company: "Test Company",
      source: "Referral",
      notes: "Requested a demo and has immediate budget",
    }),
  });
  assert.equal(created.status, 201);
  const leadId = created.body.data._id;

  const scored = await http(`/api/leads/${leadId}/score`, {
    method: "POST",
    body: JSON.stringify({ provider: "heuristic" }),
  });
  assert.equal(scored.status, 200);
  assert.equal(scored.body.data.scoring.provider, "heuristic");

  const qualified = await http(`/api/leads/${leadId}/qualify`, {
    method: "POST",
    body: JSON.stringify({ provider: "heuristic" }),
  });
  assert.equal(qualified.status, 200);
  assert.ok(["Cold", "Warm", "Hot"].includes(qualified.body.data.lead.qualification));

  const listed = await http("/api/leads?page=1&limit=10&search=Test");
  assert.equal(listed.status, 200);
  assert.equal(listed.body.pagination.total >= 1, true);

  const updated = await http(`/api/leads/${leadId}`, {
    method: "PUT",
    body: JSON.stringify({ status: "Qualified" }),
  });
  assert.equal(updated.status, 200);

  const analytics = await http("/api/analytics/dashboard");
  assert.equal(analytics.status, 200);
  assert.equal(typeof analytics.body.data.totalLeads, "number");

  const removed = await http(`/api/leads/${leadId}`, { method: "DELETE" });
  assert.equal(removed.status, 200);
});

test("validation and not-found responses are centralized", async () => {
  const invalid = await http("/api/leads", {
    method: "POST",
    body: JSON.stringify({ email: "invalid" }),
  });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.body.code, "VALIDATION_ERROR");

  const unknown = await http("/api/not-a-route");
  assert.equal(unknown.status, 404);
  assert.equal(unknown.body.code, "NOT_FOUND");
});

test("WhatsApp webhook stores a customer and conversation", async (t) => {
  if (!dbAvailable) {
    t.skip("MongoDB is unavailable in this environment");
    return;
  }
  const webhook = await http("/api/whatsapp/webhook", {
    method: "POST",
    body: JSON.stringify({
      object: "whatsapp_business_account",
      entry: [
        {
          changes: [
            {
              value: {
                contacts: [{ profile: { name: "Test Customer" } }],
                messages: [
                  {
                    id: "salespilot-test-message",
                    from: "+15550000002",
                    text: { body: "I want a demo" },
                  },
                ],
              },
            },
          ],
        },
      ],
    }),
  });
  assert.equal(webhook.status, 200);

  const conversations = await http("/api/whatsapp/conversations");
  assert.equal(conversations.status, 200);
  assert.equal(conversations.body.data.length >= 1, true);
});
