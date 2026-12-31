const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");

process.env.NODE_ENV = "test";
process.env.RATE_LIMIT_ENABLED = "false";
process.env.JWT_SECRET = "security-test-secret-at-least-32-characters";
process.env.AUTH_RATE_LIMIT_MAX = "100";

const User = require("../models/User");
const Invitation = require("../models/Invitation");
const Company = require("../models/Company");
const emailService = require("../services/emailService");
const app = require("../app");

let server;
let baseUrl;
const companyId = "000000000000000000000101";
const memberId = "000000000000000000000102";
const adminId = "000000000000000000000103";

const makeToken = (id, role = "admin") =>
  jwt.sign(
    { sub: id, role, companyId, sessionVersion: 0 },
    process.env.JWT_SECRET,
    { expiresIn: "1h" }
  );

test.before(async () => {
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
});

const request = async (path, token, options = {}) =>
  fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {}),
    },
  }).then(async (response) => ({
    status: response.status,
    body: await response.json(),
  }));

test("login rejects invalid credentials and deactivated employees", async () => {
  const originalFindOne = User.findOne;
  User.findOne = (filter) => ({
    select() {
      return Promise.resolve(
        filter.email === "inactive@example.com"
          ? {
              _id: memberId,
              email: "inactive@example.com",
              active: false,
              verifyPassword: async () => true,
            }
          : null
      );
    },
  });

  try {
    const invalid = await request("/api/auth/login", null, {
      method: "POST",
      body: JSON.stringify({ email: "missing@example.com", password: "password123" }),
    });
    assert.equal(invalid.status, 401);

    const inactive = await request("/api/auth/login", null, {
      method: "POST",
      body: JSON.stringify({ email: "inactive@example.com", password: "password123" }),
    });
    assert.equal(inactive.status, 403);
  } finally {
    User.findOne = originalFindOne;
  }
});

test("password reset rejects missing and expired tokens", async () => {
  const originalFindOne = User.findOne;
  User.findOne = () => ({ select: () => Promise.resolve(null) });
  try {
    const missing = await request("/api/auth/reset-password", null, {
      method: "POST",
      body: JSON.stringify({ password: "password123" }),
    });
    assert.equal(missing.status, 400);

    const expired = await request("/api/auth/reset-password", null, {
      method: "POST",
      body: JSON.stringify({ token: "expired-token", password: "password123" }),
    });
    assert.equal(expired.status, 400);
  } finally {
    User.findOne = originalFindOne;
  }
});

test("forgot password keeps responses private and does not claim email delivery", async () => {
  const originalFindOne = User.findOne;
  const originalSendEmail = emailService.sendEmail;
  const user = {
    passwordResetHash: null,
    passwordResetExpires: null,
    save: async () => {},
  };
  User.findOne = () => ({ select: async () => user });
  emailService.sendEmail = async () => ({ delivered: false, reason: "Email delivery is not configured" });

  try {
    const response = await request("/api/auth/forgot-password", null, {
      method: "POST",
      body: JSON.stringify({ email: "known@example.com" }),
    });
    assert.equal(response.status, 200);
    assert.equal(
      response.body.message,
      "If an account exists, password reset instructions are emailed only when email delivery is configured"
    );
    assert.ok(user.passwordResetHash);
    assert.ok(user.passwordResetExpires instanceof Date);
  } finally {
    User.findOne = originalFindOne;
    emailService.sendEmail = originalSendEmail;
  }
});

test("team endpoints reject unauthorized and cross-company operations", async () => {
  const originalFindById = User.findById;
  const originalFindOne = User.findOne;
  const originalMemberUpdate = User.findOneAndUpdate;

  User.findById = async (id) =>
    id === adminId
      ? {
          _id: adminId,
          name: "Admin",
          email: "admin@example.com",
          role: "admin",
          companyId,
          active: true,
          sessionVersion: 0,
        }
      : {
          _id: memberId,
          name: "Executive",
          email: "executive@example.com",
          role: "agent",
          companyId: "000000000000000000000999",
          active: true,
          sessionVersion: 0,
        };

  User.findOne = () => ({
    select: () => Promise.resolve({ _id: memberId, role: "agent" }),
  });
  let memberFilter;
  User.findOneAndUpdate = (filter) => {
    memberFilter = filter;
    return {
      select: () => Promise.resolve(null),
    };
  };

  try {
    const unauthorized = await request("/api/team", null);
    assert.equal(unauthorized.status, 401);

    const otherCompanyToken = makeToken(memberId, "agent");
    const forbidden = await request("/api/team", otherCompanyToken);
    assert.equal(forbidden.status, 403);

    const adminToken = makeToken(adminId, "admin");
    await request(`/api/team/members/${memberId}`, adminToken, {
      method: "PUT",
      body: JSON.stringify({ active: false }),
    });
    assert.equal(memberFilter.companyId, companyId);
  } finally {
    User.findById = originalFindById;
    User.findOne = originalFindOne;
    User.findOneAndUpdate = originalMemberUpdate;
  }
});

test("invitation accept rejects invalid and expired tokens", async () => {
  const originalFindOne = Invitation.findOne;
  Invitation.findOne = () => ({ select: () => Promise.resolve(null) });
  try {
    const invalid = await request("/api/team/invitations/accept", null, {
      method: "POST",
      body: JSON.stringify({
        token: "expired-or-invalid",
        name: "New Employee",
        password: "password123",
      }),
    });
    assert.equal(invalid.status, 400);
  } finally {
    Invitation.findOne = originalFindOne;
  }
});
