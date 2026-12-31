const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
process.env.NODE_ENV = "test";
process.env.RATE_LIMIT_ENABLED = "false";
process.env.JWT_SECRET = "unit-test-secret-at-least-32-characters";
process.env.CORS_ORIGINS = "https://dealpulse-ulkv.vercel.app/,http://localhost:3000";

const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const User = require("../models/User");
const Lead = require("../models/Lead");
const FollowUp = require("../models/FollowUp");
const Company = require("../models/Company");
const { requireAuth } = require("../middleware/auth");
const app = require("../app");

const userId = "000000000000000000000001";

const authenticate = (token) =>
  new Promise((resolve) => {
    const req = {
      get: (name) => (name.toLowerCase() === "authorization" ? `Bearer ${token}` : undefined),
      cookies: {},
    };
    requireAuth(req, {}, (error) => resolve({ error, user: req.user }));
  });

test("Express handles nested API routes and CORS preflight", async () => {
  const previousReadyState = mongoose.connection.readyState;
  mongoose.connection.readyState = 1;
  const server = http.createServer(app);

  try {
    await new Promise((resolve) => server.listen(0, resolve));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const origin = "https://dealpulse-ulkv.vercel.app";

    const preflight = await fetch(`${baseUrl}/api/whatsapp/conversations`, {
      method: "OPTIONS",
      headers: {
        Origin: origin,
        "Access-Control-Request-Method": "GET",
        "Access-Control-Request-Headers": "content-type",
      },
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-origin"), origin);

    const localPreflight = await fetch(`${baseUrl}/api/auth/register`, {
      method: "OPTIONS",
      headers: {
        Origin: "http://localhost:3000",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type",
      },
    });
    assert.equal(localPreflight.status, 204);
    assert.equal(localPreflight.headers.get("access-control-allow-origin"), "http://localhost:3000");

    const localCsrfCheck = await fetch(`${baseUrl}/api/auth/me`, {
      method: "PUT",
      headers: {
        Origin: "http://localhost:3000",
        Cookie: "access_token=stale-test-cookie",
      },
    });
    assert.equal(localCsrfCheck.status, 403);
    assert.equal((await localCsrfCheck.json()).message, "A valid CSRF token is required");

    const authPreflight = await fetch(`${baseUrl}/api/auth/register`, {
      method: "OPTIONS",
      headers: {
        Origin: origin,
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type",
      },
    });
    assert.equal(authPreflight.status, 204);
    assert.equal(authPreflight.headers.get("access-control-allow-origin"), origin);

    const unauthenticated = await fetch(`${baseUrl}/api/auth/me`);
    assert.equal(unauthenticated.status, 401);

    const dashboard = await fetch(`${baseUrl}/api/analytics/dashboard`);
    assert.equal(dashboard.status, 401);

    const whatsappStatus = await fetch(`${baseUrl}/api/whatsapp/status`);
    assert.equal(whatsappStatus.status, 401);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    mongoose.connection.readyState = previousReadyState;
  }
});

test("requireAuth verifies login-style tokens with JWT_SECRET and loads the matching user", async () => {
  const previousFindById = User.findById;
  let queriedUserId;
  User.findById = async (id) => {
    queriedUserId = id;
    return {
      _id: userId,
      name: "Test User",
      email: "test@example.invalid",
      role: "company_admin",
      companyId: "000000000000000000000101",
    };
  };

  try {
    const token = jwt.sign({ sub: userId }, process.env.JWT_SECRET, { expiresIn: "1h" });
    const result = await authenticate(token);

    assert.equal(result.error, undefined);
    assert.equal(queriedUserId, userId);
    assert.equal(result.user.id, userId);
    assert.equal(result.user.email, "test@example.invalid");
  } finally {
    User.findById = previousFindById;
  }
});

test("requireAuth rejects expired tokens and tokens signed with a previous secret", async () => {
  const expiredToken = jwt.sign({ sub: userId }, process.env.JWT_SECRET, { expiresIn: "-1s" });
  const previousSecretToken = jwt.sign({ sub: userId }, "previous-unit-test-secret", {
    expiresIn: "1h",
  });

  for (const token of [expiredToken, previousSecretToken]) {
    const result = await authenticate(token);
    assert.equal(result.error.statusCode, 401);
    assert.equal(result.error.message, "Invalid or expired authentication token");
  }
});

test("dashboard API accepts valid Bearer JWTs and rejects expired JWTs without an API key", async () => {
  const previousApiKey = process.env.API_KEY;
  const previousFindById = User.findById;
  const previousCountDocuments = Lead.countDocuments;
  const previousAggregate = Lead.aggregate;
  const previousFollowUpCountDocuments = FollowUp.countDocuments;
  const previousCompanyFindOne = Company.findOne;
  delete process.env.API_KEY;

  User.findById = async () => ({
    _id: userId,
    name: "Test User",
    email: "test@example.invalid",
    role: "company_admin",
    companyId: "000000000000000000000101",
  });
  Lead.countDocuments = async () => 0;
  Lead.aggregate = async () => [];
  FollowUp.countDocuments = async () => 0;
  Company.findOne = () => ({ select: async () => ({ _id: "000000000000000000000101" }) });

  const server = app.listen(0);
  try {
    await new Promise((resolve) => server.once("listening", resolve));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const validToken = jwt.sign({ sub: userId }, process.env.JWT_SECRET, { expiresIn: "1h" });
    const dashboard = await fetch(`${baseUrl}/api/analytics/dashboard`, {
      headers: { Authorization: `Bearer ${validToken}` },
    });
    assert.equal(dashboard.status, 200);
    assert.equal((await dashboard.json()).data.trends.length, 30);

    const expiredToken = jwt.sign({ sub: userId }, process.env.JWT_SECRET, { expiresIn: "-1s" });
    const rejectedDashboard = await fetch(`${baseUrl}/api/analytics/dashboard`, {
      headers: { Authorization: `Bearer ${expiredToken}` },
    });
    assert.equal(rejectedDashboard.status, 401);
    assert.equal(
      (await rejectedDashboard.json()).message,
      "Invalid or expired authentication token"
    );
  } finally {
    await new Promise((resolve) => server.close(resolve));
    User.findById = previousFindById;
    Lead.countDocuments = previousCountDocuments;
    Lead.aggregate = previousAggregate;
    FollowUp.countDocuments = previousFollowUpCountDocuments;
    Company.findOne = previousCompanyFindOne;
    if (previousApiKey === undefined) delete process.env.API_KEY;
    else process.env.API_KEY = previousApiKey;
  }
});
