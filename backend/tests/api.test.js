const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const twilio = require("twilio");

process.env.NODE_ENV = "test";
process.env.RATE_LIMIT_ENABLED = "false";
process.env.AUTH_LEGACY_BEARER = "true";
process.env.AUTH_RATE_LIMIT_MAX = "100";
process.env.AI_PROVIDER = "heuristic";
process.env.JWT_SECRET = "integration-test-secret-at-least-32-characters";
process.env.API_KEY = "integration-test-api-key";

const mongoose = require("mongoose");
const connectDB = require("../config/db");
const app = require("../app");
const Lead = require("../models/Lead");
const FollowUp = require("../models/FollowUp");
const Customer = require("../models/Customer");
const Conversation = require("../models/Conversation");
const User = require("../models/User");
const Company = require("../models/Company");
const AuthSession = require("../models/AuthSession");
const CompanyRegistration = require("../models/CompanyRegistration");
const { createSuperAdmin } = require("../scripts/bootstrapSuperAdmin");

let server;
let baseUrl;
let authToken;
let databaseConnected = false;
const testCustomerPhones = ["+15550000002", "+15550000003"];
const testLeadEmails = [
  "lead@dealpulse-test.invalid",
  "intelligence@dealpulse-test.invalid",
  "browserlead@dealpulse-test.invalid",
  "e2elead@dealpulse-test.invalid",
  "followup@dealpulse-test.invalid",
];
const testUserEmails = [
  "integration@dealpulse-test.invalid",
  "browser-flow@dealpulse-test.invalid",
  "e2e@dealpulse-test.invalid",
  "integration-platform@dealpulse-test.invalid",
];

const clearTestFixtures = async () => {
  const testLeads = await Lead.find({ email: { $in: testLeadEmails } }).select("_id");
  const customers = await Customer.find({ phone: { $in: testCustomerPhones } }).select("_id");
  const users = await User.find({ email: { $in: testUserEmails } }).select("_id companyId");
  const companyIds = users.map((user) => user.companyId).filter(Boolean);
  await Conversation.deleteMany({
    $or: [
      { customer: { $in: customers.map((customer) => customer._id) } },
      ...(companyIds.length ? [{ companyId: { $in: companyIds } }] : []),
    ],
  });
  await Promise.all([
    CompanyRegistration.deleteMany({ ownerEmail: { $in: testUserEmails } }),
    FollowUp.deleteMany({
      $or: [
        { lead: { $in: testLeads.map((lead) => lead._id) } },
        ...(companyIds.length ? [{ companyId: { $in: companyIds } }] : []),
      ],
    }),
    Lead.deleteMany({
      $or: [
        { email: { $in: testLeadEmails } },
        ...(companyIds.length ? [{ companyId: { $in: companyIds } }] : []),
      ],
    }),
    Customer.deleteMany({
      $or: [
        { phone: { $in: testCustomerPhones } },
        ...(companyIds.length ? [{ companyId: { $in: companyIds } }] : []),
      ],
    }),
    AuthSession.deleteMany({ userId: { $in: users.map((user) => user._id) } }),
    User.deleteMany({ _id: { $in: users.map((user) => user._id) } }),
    Company.deleteMany({ _id: { $in: companyIds } }),
  ]);
};

test.before(async () => {
  if (!process.env.MONGO_URI) {
    throw new Error("MONGO_URI must explicitly point to a dedicated test database");
  }
  const databaseName = new URL(process.env.MONGO_URI).pathname.slice(1).split("/")[0];
  if (!/(?:^|[_-])(test|testing|integration)(?:$|[_-])/i.test(databaseName)) {
    throw new Error("Integration tests require a database name containing test or integration");
  }
  await connectDB();
  databaseConnected = true;
  await clearTestFixtures();
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  if (databaseConnected) await clearTestFixtures();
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
      "x-api-key": process.env.API_KEY,
      ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
      ...(options.headers || {}),
    },
  });
  const body = await response.json();
  return { status: response.status, body };
};

test("health, lead CRUD, scoring, qualification, search, and analytics work", async () => {
  const root = await http("/");
  assert.equal(root.status, 200);

  const health = await http("/api/health");
  assert.equal(health.status, 200);
  assert.equal(health.body.database, "connected");

  const created = await http("/api/leads", {
    method: "POST",
    body: JSON.stringify({
      name: "Test Lead",
      email: "lead@dealpulse-test.invalid",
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

  const emailSearch = await http("/api/leads?search=lead%40dealpulse-test.invalid");
  assert.equal(emailSearch.status, 200);
  assert.deepEqual(emailSearch.body.data.map((lead) => lead._id), [leadId]);

  const companySearch = await http("/api/leads?search=Test%20Company");
  assert.equal(companySearch.status, 200);
  assert.deepEqual(companySearch.body.data.map((lead) => lead._id), [leadId]);

  const analyticsBeforeUpdate = await http("/api/analytics/dashboard");
  assert.equal(analyticsBeforeUpdate.status, 200);

  const updated = await http(`/api/leads/${leadId}`, {
    method: "PUT",
    body: JSON.stringify({ name: "Test Lead Updated", status: "Qualified" }),
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.data.name, "Test Lead Updated");

  const persisted = await http(`/api/leads/${leadId}`);
  assert.equal(persisted.status, 200);
  assert.equal(persisted.body.data.status, "Qualified");
  assert.equal(persisted.body.data.name, "Test Lead Updated");

  const statusFilter = await http(
    "/api/leads?status=Qualified&search=lead%40dealpulse-test.invalid"
  );
  assert.equal(statusFilter.status, 200);
  assert.deepEqual(statusFilter.body.data.map((lead) => lead._id), [leadId]);

  const qualificationFilter = await http(
    `/api/leads?qualification=${encodeURIComponent(qualified.body.data.lead.qualification)}&search=lead%40dealpulse-test.invalid`
  );
  assert.equal(qualificationFilter.status, 200);
  assert.deepEqual(qualificationFilter.body.data.map((lead) => lead._id), [leadId]);

  const analytics = await http("/api/analytics/dashboard");
  assert.equal(analytics.status, 200);
  assert.equal(analytics.body.data.totalLeads, 1);
  assert.equal(analytics.body.data.qualifiedLeads, 1);
  assert.equal(analytics.body.data.conversionRate, 0);
  assert.equal(analytics.body.data.trends.length, 30);
  assert.equal(analytics.body.data.trends.reduce((sum, day) => sum + day.count, 0), 1);
  assert.equal(
    analytics.body.data.qualifiedLeads,
    analyticsBeforeUpdate.body.data.qualifiedLeads + 1
  );

  const converted = await http(`/api/leads/${leadId}`, {
    method: "PUT",
    body: JSON.stringify({ status: "Converted" }),
  });
  assert.equal(converted.status, 200);
  const analyticsAfterConversion = await http("/api/analytics/dashboard");
  assert.equal(
    analyticsAfterConversion.body.data.convertedLeads,
    analytics.body.data.convertedLeads + 1
  );
  assert.equal(
    analyticsAfterConversion.body.data.conversionRate,
    Number(
      (
        (analyticsAfterConversion.body.data.convertedLeads /
          analyticsAfterConversion.body.data.totalLeads) *
        100
      ).toFixed(2)
    )
  );

  const removed = await http(`/api/leads/${leadId}`, { method: "DELETE" });
  assert.equal(removed.status, 200);
  const afterDelete = await http("/api/leads?search=lead%40dealpulse-test.invalid");
  assert.equal(afterDelete.status, 200);
  assert.equal(afterDelete.body.pagination.total, 0);
  const analyticsAfterDelete = await http("/api/analytics/dashboard");
  assert.equal(
    analyticsAfterDelete.body.data.totalLeads,
    analyticsAfterConversion.body.data.totalLeads - 1
  );
  assert.equal(
    analyticsAfterDelete.body.data.convertedLeads,
    analyticsAfterConversion.body.data.convertedLeads - 1
  );
  assert.equal(
    analyticsAfterDelete.body.data.trends.reduce((sum, day) => sum + day.count, 0),
    analyticsAfterConversion.body.data.trends.reduce((sum, day) => sum + day.count, 0) - 1
  );
});

test("follow-ups persist, transition to history, filter by due status, and update dashboard counts", async () => {
  const leadResponse = await http("/api/leads", {
    method: "POST",
    body: JSON.stringify({
      name: "Follow-up Test Lead",
      email: "followup@dealpulse-test.invalid",
      phone: "+15550000006",
      company: "Follow-up Test Company",
      source: "Referral",
    }),
  });
  assert.equal(leadResponse.status, 201);
  const leadId = leadResponse.body.data._id;
  const before = await http("/api/analytics/dashboard");
  assert.equal(before.status, 200);

  const dueAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const created = await http("/api/follow-ups", {
    method: "POST",
    body: JSON.stringify({
      leadId,
      title: "Call about the demo",
      notes: "Ask about the evaluation timeline.",
      dueAt,
    }),
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.data.status, "Pending");
  const followUpId = created.body.data._id;

  const updatedDueAt = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
  const updated = await http(`/api/follow-ups/${followUpId}`, {
    method: "PUT",
    body: JSON.stringify({ title: "Confirm the demo time", dueAt: updatedDueAt }),
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.data.title, "Confirm the demo time");
  assert.equal(new Date(updated.body.data.dueAt).toISOString(), updatedDueAt);

  const upcoming = await http(`/api/follow-ups?view=upcoming&leadId=${leadId}`);
  assert.equal(upcoming.status, 200);
  assert.equal(upcoming.body.data.length, 1);
  assert.equal(upcoming.body.data[0]._id, followUpId);
  assert.equal(upcoming.body.data[0].lead.name, "Follow-up Test Lead");

  const overdueCreated = await http("/api/follow-ups", {
    method: "POST",
    body: JSON.stringify({
      leadId,
      title: "Review the previous quote",
      dueAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
    }),
  });
  assert.equal(overdueCreated.status, 201);
  const overdueId = overdueCreated.body.data._id;
  assert.equal(overdueCreated.body.data.status, "Overdue");

  const overdue = await http(`/api/follow-ups?view=overdue&leadId=${leadId}`);
  assert.equal(overdue.status, 200);
  assert.deepEqual(overdue.body.data.map((item) => item._id), [overdueId]);
  assert.equal(overdue.body.data[0].status, "Overdue");

  const withPendingFollowUps = await http("/api/analytics/dashboard");
  assert.equal(
    withPendingFollowUps.body.data.upcomingFollowUps,
    before.body.data.upcomingFollowUps + 1
  );
  assert.equal(
    withPendingFollowUps.body.data.overdueFollowUps,
    before.body.data.overdueFollowUps + 1
  );

  const completed = await http(`/api/follow-ups/${followUpId}`, {
    method: "PUT",
    body: JSON.stringify({ status: "Completed" }),
  });
  assert.equal(completed.status, 200);
  assert.equal(completed.body.data.status, "Completed");
  assert.ok(completed.body.data.completedAt);
  const history = await http(`/api/follow-ups?view=history&leadId=${leadId}`);
  assert.equal(history.status, 200);
  assert.deepEqual(history.body.data.map((item) => item._id), [followUpId]);

  const afterCompletion = await http("/api/analytics/dashboard");
  assert.equal(
    afterCompletion.body.data.upcomingFollowUps,
    before.body.data.upcomingFollowUps
  );
  assert.equal(
    afterCompletion.body.data.overdueFollowUps,
    before.body.data.overdueFollowUps + 1
  );

  const deletedOverdue = await http(`/api/follow-ups/${overdueId}`, { method: "DELETE" });
  assert.equal(deletedOverdue.status, 200);
  const deletedCompleted = await http(`/api/follow-ups/${followUpId}`, { method: "DELETE" });
  assert.equal(deletedCompleted.status, 200);
  const emptyHistory = await http(`/api/follow-ups?view=history&leadId=${leadId}`);
  assert.deepEqual(emptyHistory.body.data, []);

  const afterDelete = await http("/api/analytics/dashboard");
  assert.equal(
    afterDelete.body.data.upcomingFollowUps,
    before.body.data.upcomingFollowUps
  );
  assert.equal(
    afterDelete.body.data.overdueFollowUps,
    before.body.data.overdueFollowUps
  );

  const deletedLead = await http(`/api/leads/${leadId}`, { method: "DELETE" });
  assert.equal(deletedLead.status, 200);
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

test("protected API fails closed without configured authentication", async () => {
  const previousApiKey = process.env.API_KEY;
  const previousJwtSecret = process.env.JWT_SECRET;
  delete process.env.API_KEY;
  delete process.env.JWT_SECRET;

  try {
    const unconfigured = await http("/api/leads", {
      headers: { "x-api-key": "" },
    });
    assert.equal(unconfigured.status, 503);
    assert.equal(unconfigured.body.code, "INTEGRATION_NOT_CONFIGURED");

    process.env.JWT_SECRET = "integration-test-secret-at-least-32-characters";
    const anonymous = await http("/api/leads", {
      headers: { "x-api-key": "", Authorization: "" },
    });
    assert.equal(anonymous.status, 401);
    assert.equal(anonymous.body.code, "UNAUTHORIZED");
  } finally {
    if (previousApiKey === undefined) delete process.env.API_KEY;
    else process.env.API_KEY = previousApiKey;
    if (previousJwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousJwtSecret;
  }
});

test("Twilio webhook stores customer messages, handles duplicates and updates delivery", async () => {
  const previous = {
    provider: process.env.WHATSAPP_PROVIDER,
    sid: process.env.TWILIO_ACCOUNT_SID,
    token: process.env.TWILIO_AUTH_TOKEN,
    number: process.env.TWILIO_WHATSAPP_NUMBER,
    webhookUrl: process.env.TWILIO_WEBHOOK_URL,
    companyId: process.env.WHATSAPP_COMPANY_ID,
  };
  const authToken = "twilio-integration-test-token";
  const webhookUrl = "https://public.example.test/api/whatsapp/webhook";
  process.env.WHATSAPP_PROVIDER = "twilio";
  process.env.TWILIO_ACCOUNT_SID = "ACintegration-test";
  process.env.TWILIO_AUTH_TOKEN = authToken;
  process.env.TWILIO_WHATSAPP_NUMBER = "whatsapp:+14155238886";
  process.env.TWILIO_WEBHOOK_URL = webhookUrl;
  const webhookCompany = await Company.create({
    name: "Webhook Integration",
    slug: `webhook-integration-${Date.now()}`,
  });
  process.env.WHATSAPP_COMPANY_ID = String(webhookCompany._id);

  const postWebhook = (fields, signature) =>
    http("/api/whatsapp/webhook", {
      method: "POST",
      body: new URLSearchParams(fields).toString(),
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "X-Twilio-Signature": signature,
      },
    });
  const signWebhook = (fields) =>
    twilio.getExpectedTwilioSignature(authToken, webhookUrl, fields);

  try {
    const incoming = {
      AccountSid: "ACintegration-test",
      From: "whatsapp:+15550000002",
      To: "whatsapp:+14155238886",
      MessageSid: "SM-dealpulse-integration-test",
      ProfileName: "Test Customer",
      Body: "I want a demo",
    };
    const invalidSignature = await postWebhook(incoming, "invalid-signature");
    assert.equal(invalidSignature.status, 403);

    const webhook = await postWebhook(incoming, signWebhook(incoming));
    assert.equal(webhook.status, 200);

    const conversations = await http("/api/whatsapp/conversations");
    assert.equal(conversations.status, 200);
    assert.equal(conversations.body.data.length >= 1, true);

    const conversationId = webhook.body.data.conversationId;
    const storedConversation = await Conversation.findById(conversationId).select("companyId");
    assert.equal(String(storedConversation.companyId), String(webhookCompany._id));
    const conversation = await http(`/api/whatsapp/conversations/${conversationId}`);
    assert.equal(conversation.status, 200);
    assert.equal(conversation.body.data.messages[0].text, "I want a demo");
    assert.equal(conversation.body.data.provider, "twilio");

    const missingConversation = await http("/api/whatsapp/send", {
      method: "POST",
      body: JSON.stringify({
        to: "+15550000002",
        text: "Test message",
        conversationId: "000000000000000000000000",
      }),
    });
    assert.equal(missingConversation.status, 404);
    assert.equal(missingConversation.body.code, "CONVERSATION_NOT_FOUND");

    const updatedConversation = await http(`/api/whatsapp/conversations/${conversationId}`, {
      method: "PUT",
      body: JSON.stringify({ status: "pending" }),
    });
    assert.equal(updatedConversation.status, 200);
    assert.equal(updatedConversation.body.data.status, "pending");

    const duplicate = await postWebhook(incoming, signWebhook(incoming));
    assert.equal(duplicate.status, 200);
    assert.equal(duplicate.body.data.duplicate, true);

    const statusFields = {
      AccountSid: "ACintegration-test",
      MessageSid: incoming.MessageSid,
      MessageStatus: "delivered",
    };
    const status = await postWebhook(statusFields, signWebhook(statusFields));
    assert.equal(status.status, 200);
    assert.equal(status.body.data.status, "delivered");

    const savedSid = process.env.TWILIO_ACCOUNT_SID;
    const savedToken = process.env.TWILIO_AUTH_TOKEN;
    const savedNumber = process.env.TWILIO_WHATSAPP_NUMBER;
    delete process.env.TWILIO_ACCOUNT_SID;
    delete process.env.TWILIO_AUTH_TOKEN;
    delete process.env.TWILIO_WHATSAPP_NUMBER;
    try {
      const notConfigured = await http("/api/whatsapp/send", {
        method: "POST",
        body: JSON.stringify({
          to: "+15550000002",
          text: "This must not be sent",
          conversationId,
        }),
      });
      assert.equal(notConfigured.status, 503);
      assert.equal(notConfigured.body.code, "INTEGRATION_NOT_CONFIGURED");
      assert.deepEqual(notConfigured.body.details.missing, [
        "TWILIO_ACCOUNT_SID",
        "TWILIO_AUTH_TOKEN",
        "TWILIO_WHATSAPP_NUMBER",
      ]);
    } finally {
      process.env.TWILIO_ACCOUNT_SID = savedSid;
      process.env.TWILIO_AUTH_TOKEN = savedToken;
      process.env.TWILIO_WHATSAPP_NUMBER = savedNumber;
    }
  } finally {
    await Promise.all([
      Conversation.deleteMany({ companyId: webhookCompany._id }),
      Customer.deleteMany({ companyId: webhookCompany._id }),
      Company.deleteOne({ _id: webhookCompany._id }),
    ]);
    for (const [key, envName] of Object.entries({
      provider: "WHATSAPP_PROVIDER",
      sid: "TWILIO_ACCOUNT_SID",
      token: "TWILIO_AUTH_TOKEN",
      number: "TWILIO_WHATSAPP_NUMBER",
      webhookUrl: "TWILIO_WEBHOOK_URL",
      companyId: "WHATSAPP_COMPANY_ID",
    })) {
      if (previous[key] === undefined) delete process.env[envName];
      else process.env[envName] = previous[key];
    }
  }
});

test("authentication, protected customer CRUD, and lead intelligence work", async () => {
  const registration = await http("/api/auth/company-register", {
    method: "POST",
    body: JSON.stringify({
      name: "Integration Admin",
      companyName: "Integration Admin Workspace",
      email: "integration@dealpulse-test.invalid",
      businessEmail: "integration-business@dealpulse-test.invalid",
      password: "integration-password",
      industry: "Software",
      country: "United States",
    }),
  });
  assert.equal(registration.status, 202);
  assert.equal(registration.body.data.status, "pending");
  assert.equal(await Company.exists({ businessEmail: "integration-business@dealpulse-test.invalid" }), null);

  const platformAdmin = await createSuperAdmin({
    name: "Integration Platform",
    email: "integration-platform@dealpulse-test.invalid",
    password: "Platform-integration-password-123!",
  });
  const platformToken = jwt.sign(
    { sub: String(platformAdmin._id), sessionVersion: platformAdmin.sessionVersion || 0 },
    process.env.JWT_SECRET,
    { expiresIn: "1h" }
  );
  const approval = await http(`/api/platform/company-registrations/${registration.body.data.id}/approve`, {
    method: "POST",
    headers: { Authorization: `Bearer ${platformToken}` },
    body: JSON.stringify({}),
  });
  assert.equal(approval.status, 200);
  assert.ok(approval.body.data.companyId);
  const savedRegistration = await CompanyRegistration.findById(registration.body.data.id).select("+passwordHash");
  assert.equal(savedRegistration.status, "approved");
  assert.equal(savedRegistration.passwordHash, undefined);

  const loggedIn = await http("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({
      email: "integration@dealpulse-test.invalid",
      password: "integration-password",
    }),
  });
  assert.equal(loggedIn.status, 200);
  authToken = loggedIn.body.data.token;

  const me = await http("/api/auth/me");
  assert.equal(me.status, 200);
  assert.equal(me.body.data.email, "integration@dealpulse-test.invalid");

  const dashboard = await http("/api/analytics/dashboard", {
    headers: { "x-api-key": "", Authorization: `Bearer ${authToken}` },
  });
  assert.equal(dashboard.status, 200);

  const expiredToken = jwt.sign(
    { sub: "000000000000000000000000" },
    process.env.JWT_SECRET,
    { expiresIn: "-1s" }
  );
  const expiredDashboard = await http("/api/analytics/dashboard", {
    headers: { "x-api-key": "", Authorization: `Bearer ${expiredToken}` },
  });
  assert.equal(expiredDashboard.status, 401);
  assert.equal(expiredDashboard.body.message, "Invalid or expired authentication token");

  const oldSecretToken = jwt.sign(
    { sub: "000000000000000000000000" },
    "previous-integration-test-secret",
    { expiresIn: "1h" }
  );
  const oldSecretDashboard = await http("/api/analytics/dashboard", {
    headers: { "x-api-key": "", Authorization: `Bearer ${oldSecretToken}` },
  });
  assert.equal(oldSecretDashboard.status, 401);
  assert.equal(oldSecretDashboard.body.message, "Invalid or expired authentication token");

  const created = await http("/api/customers", {
    method: "POST",
    body: JSON.stringify({ name: "Customer One", phone: "+15550000003" }),
  });
  assert.equal(created.status, 201);

  const listed = await http("/api/customers?search=Customer");
  assert.equal(listed.status, 200);
  assert.equal(listed.body.data.length >= 1, true);

  const customerId = created.body.data._id;
  const updated = await http(`/api/customers/${customerId}`, {
    method: "PUT",
    body: JSON.stringify({ name: "Customer Updated" }),
  });
  assert.equal(updated.status, 200);
  const removed = await http(`/api/customers/${customerId}`, { method: "DELETE" });
  assert.equal(removed.status, 200);

  const lead = await http("/api/leads", {
    method: "POST",
    body: JSON.stringify({
      name: "Intelligence Lead",
      phone: "+15550000004",
      email: "intelligence@dealpulse-test.invalid",
      company: "Intelligence Company",
      source: "Referral",
      notes: "Ready for a discovery call with a confirmed budget",
    }),
  });
  assert.equal(lead.status, 201);

  const intelligence = await http(`/api/leads/${lead.body.data._id}/intelligence`);
  assert.equal(intelligence.status, 200);
  assert.equal(intelligence.body.data.provider, "heuristic");
  assert.equal(intelligence.body.data.insightsProvider, "rule-based");
  assert.ok(intelligence.body.data.strengths.length > 0);
  assert.ok(intelligence.body.data.weaknesses.length > 0);
  assert.ok(intelligence.body.data.buyingIntentIndicators.length > 0);
  assert.ok(intelligence.body.data.riskFactors.length > 0);
  assert.ok(intelligence.body.data.recommendedActions.length > 0);
  assert.ok(intelligence.body.data.suggestedFollowUpMessage);
  assert.ok(intelligence.body.data.conversionStrategy);
  const persistedLead = await Lead.findById(lead.body.data._id);
  assert.equal(persistedLead.aiProvider, "heuristic");
  assert.equal(persistedLead.aiInsights.insightsProvider, "rule-based");
  assert.ok(persistedLead.aiInsights.recommendedActions.length > 0);
  assert.ok(persistedLead.lastScoredAt);

  const previousOpenAiKey = process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  try {
    const fallbackScoring = await http(`/api/leads/${lead.body.data._id}/score`, {
      method: "POST",
      body: JSON.stringify({ provider: "openai" }),
    });
    assert.equal(fallbackScoring.status, 200);
    assert.equal(fallbackScoring.body.data.scoring.fallback, true);
    assert.equal(fallbackScoring.body.data.scoring.insightsProvider, "rule-based");
  } finally {
    if (previousOpenAiKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = previousOpenAiKey;
  }
});
