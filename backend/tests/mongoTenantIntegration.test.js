const test = require("node:test");
const assert = require("node:assert/strict");

process.env.NODE_ENV = "test";
process.env.RATE_LIMIT_ENABLED = "false";
process.env.JWT_SECRET = "mongo-integration-secret-at-least-32-characters";
process.env.AI_PROVIDER = "heuristic";
process.env.APP_URL = "http://localhost:3000";
process.env.PASSWORD_RESET_TTL_MINUTES = "30";
process.env.INVITATION_TTL_MINUTES = "60";

const mongoose = require("mongoose");
const connectDB = require("../config/db");
const app = require("../app");
const Company = require("../models/Company");
const User = require("../models/User");
const Lead = require("../models/Lead");
const Customer = require("../models/Customer");
const Conversation = require("../models/Conversation");
const FollowUp = require("../models/FollowUp");
const Invitation = require("../models/Invitation");

let server;
let baseUrl;
let companyAId;
let companyBId;

const fixtureEmails = [
  "tenant-a-admin@dealpulse-test.invalid",
  "tenant-b-admin@dealpulse-test.invalid",
  "tenant-a-exec@dealpulse-test.invalid",
  "tenant-reset@dealpulse-test.invalid",
];
const fixturePhones = ["+15550001001", "+15550001002"];

const http = async (path, token, options = {}) => {
  const response = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {}),
    },
  });
  return { status: response.status, body: await response.json() };
};

const cleanupFixtures = async () => {
  if (!mongoose.connection.readyState) return;
  await Promise.all([
    Lead.deleteMany({ email: /tenant-|trace-/i }),
    Customer.deleteMany({ phone: { $in: fixturePhones } }),
    User.deleteMany({ email: { $in: fixtureEmails } }),
  ]);
  if (companyAId || companyBId) {
    const ids = [companyAId, companyBId].filter(Boolean);
    await Promise.all([
      Lead.deleteMany({ companyId: { $in: ids } }),
      Customer.deleteMany({ companyId: { $in: ids } }),
      Conversation.deleteMany({ companyId: { $in: ids } }),
      FollowUp.deleteMany({ companyId: { $in: ids } }),
      Invitation.deleteMany({ companyId: { $in: ids } }),
      User.deleteMany({ companyId: { $in: ids } }),
      Company.deleteMany({ _id: { $in: ids } }),
    ]);
  }
};

test.before(async () => {
  if (!process.env.MONGO_URI) {
    throw new Error("MONGO_URI must explicitly point to a dedicated test database");
  }
  let databaseName;
  try {
    databaseName = new URL(process.env.MONGO_URI).pathname.slice(1).split("/")[0];
  } catch {
    throw new Error("MONGO_URI must be a valid MongoDB URI");
  }
  if (!/(?:^|[_-])(test|testing|integration)(?:$|[_-])/i.test(databaseName)) {
    throw new Error("Integration tests require a database name containing test or integration");
  }
  await connectDB();
  await cleanupFixtures();
  await Promise.all([
    Lead.createIndexes(),
    Customer.createIndexes(),
    Conversation.createIndexes(),
    FollowUp.createIndexes(),
    User.createIndexes(),
  ]);
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  await cleanupFixtures();
  if (server) await new Promise((resolve) => server.close(resolve));
  await mongoose.disconnect();
});

test("real MongoDB isolates two companies and enforces cross-company access", async () => {
  const registerA = await http("/api/auth/register", null, {
    method: "POST",
    body: JSON.stringify({
      name: "Tenant A Admin",
      companyName: "Tenant A Integration",
      email: fixtureEmails[0],
      password: "tenant-a-password",
    }),
  });
  assert.equal(registerA.status, 201);

  const registerB = await http("/api/auth/register", null, {
    method: "POST",
    body: JSON.stringify({
      name: "Tenant B Admin",
      companyName: "Tenant B Integration",
      email: fixtureEmails[1],
      password: "tenant-b-password",
    }),
  });
  assert.equal(registerB.status, 201);

  const tokenA = registerA.body.data.token;
  const tokenB = registerB.body.data.token;
  companyAId = registerA.body.data.user.companyId;
  companyBId = registerB.body.data.user.companyId;
  assert.notEqual(companyAId, companyBId);

  const persistedA = await User.findOne({ email: fixtureEmails[0] }).select("+passwordHash");
  const persistedB = await User.findOne({ email: fixtureEmails[1] }).select("+passwordHash");
  assert.equal(String(persistedA.companyId), companyAId);
  assert.equal(String(persistedB.companyId), companyBId);
  assert.ok(persistedA.passwordHash);
  assert.notEqual(persistedA.passwordHash, "tenant-a-password");

  const leadA = await http("/api/leads", tokenA, {
    method: "POST",
    body: JSON.stringify({
      name: "Tenant A Lead",
      email: "tenant-a-lead@dealpulse-test.invalid",
      phone: "+15550001011",
      company: "Tenant A",
      source: "Referral",
    }),
  });
  const leadB = await http("/api/leads", tokenB, {
    method: "POST",
    body: JSON.stringify({
      name: "Tenant B Lead",
      email: "tenant-b-lead@dealpulse-test.invalid",
      phone: "+15550001012",
      company: "Tenant B",
      source: "Referral",
    }),
  });
  assert.equal(leadA.status, 201);
  assert.equal(leadB.status, 201);
  assert.equal(String(leadA.body.data.companyId), companyAId);
  assert.equal(String(leadB.body.data.companyId), companyBId);

  const customerA = await http("/api/customers", tokenA, {
    method: "POST",
    body: JSON.stringify({ name: "Tenant A Customer", phone: fixturePhones[0] }),
  });
  const customerB = await http("/api/customers", tokenB, {
    method: "POST",
    body: JSON.stringify({ name: "Tenant B Customer", phone: fixturePhones[1] }),
  });
  assert.equal(customerA.status, 201);
  assert.equal(customerB.status, 201);

  const conversationB = await http("/api/whatsapp/conversations", tokenB, {
    method: "POST",
    body: JSON.stringify({
      customerId: customerB.body.data._id,
      leadId: leadB.body.data._id,
      subject: "Tenant B conversation",
    }),
  });
  assert.equal(conversationB.status, 201);

  const followUpB = await http("/api/follow-ups", tokenB, {
    method: "POST",
    body: JSON.stringify({
      leadId: leadB.body.data._id,
      title: "Tenant B follow-up",
      dueAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    }),
  });
  assert.equal(followUpB.status, 201);

  const leadRead = await http(`/api/leads/${leadB.body.data._id}`, tokenA);
  const leadUpdate = await http(`/api/leads/${leadB.body.data._id}`, tokenA, {
    method: "PUT",
    body: JSON.stringify({ name: "Cross-company update" }),
  });
  const leadDelete = await http(`/api/leads/${leadB.body.data._id}`, tokenA, {
    method: "DELETE",
  });
  assert.equal(leadRead.status, 404);
  assert.equal(leadUpdate.status, 404);
  assert.equal(leadDelete.status, 404);

  const customerRead = await http(`/api/customers/${customerB.body.data._id}`, tokenA);
  const customerUpdate = await http(`/api/customers/${customerB.body.data._id}`, tokenA, {
    method: "PUT",
    body: JSON.stringify({ name: "Cross-company update" }),
  });
  const customerDelete = await http(`/api/customers/${customerB.body.data._id}`, tokenA, {
    method: "DELETE",
  });
  assert.equal(customerRead.status, 404);
  assert.equal(customerUpdate.status, 404);
  assert.equal(customerDelete.status, 404);

  const conversationId = conversationB.body.data._id;
  const conversationRead = await http(`/api/whatsapp/conversations/${conversationId}`, tokenA);
  const conversationUpdate = await http(`/api/whatsapp/conversations/${conversationId}`, tokenA, {
    method: "PUT",
    body: JSON.stringify({ status: "Closed" }),
  });
  const conversationDelete = await http(`/api/whatsapp/conversations/${conversationId}`, tokenA, {
    method: "DELETE",
  });
  assert.equal(conversationRead.status, 404);
  assert.equal(conversationUpdate.status, 404);
  assert.equal(conversationDelete.status, 404);

  const followUpId = followUpB.body.data._id;
  const followUpRead = await http(`/api/follow-ups?view=upcoming&leadId=${leadB.body.data._id}`, tokenA);
  const followUpUpdate = await http(`/api/follow-ups/${followUpId}`, tokenA, {
    method: "PUT",
    body: JSON.stringify({ title: "Cross-company update" }),
  });
  assert.equal(followUpRead.status, 200);
  assert.deepEqual(followUpRead.body.data, []);
  const followUpDelete = await http(`/api/follow-ups/${followUpId}`, tokenA, {
    method: "DELETE",
  });
  assert.equal(followUpUpdate.status, 404);
  assert.equal(followUpDelete.status, 404);

  const persistedBLead = await Lead.findById(leadB.body.data._id);
  assert.equal(String(persistedBLead.companyId), companyBId);
  assert.equal(persistedBLead.name, "Tenant B Lead");

  const leadIndexes = await Lead.collection.indexes();
  assert.ok(leadIndexes.some((index) => index.key.companyId === 1));
  assert.equal(Lead.schema.path("companyId").instance, "ObjectId");
});

test("real MongoDB verifies role permissions and invitation acceptance", async () => {
  const registered = await http("/api/auth/register", null, {
    method: "POST",
    body: JSON.stringify({
      name: "Tenant Role Admin",
      companyName: "Tenant Role Integration",
      email: "tenant-role-admin@dealpulse-test.invalid",
      password: "role-admin-password",
    }),
  });
  assert.equal(registered.status, 201);
  const companyId = registered.body.data.user.companyId;
  companyAId = companyId;
  const adminToken = registered.body.data.token;

  const invited = await http("/api/team/invitations", adminToken, {
    method: "POST",
    body: JSON.stringify({
      email: fixtureEmails[2],
      role: "sales_executive",
    }),
  });
  assert.equal(invited.status, 201);

  const persistedInvitation = await Invitation.findOne({ email: fixtureEmails[2] }).select("+tokenHash");
  assert.equal(String(persistedInvitation.companyId), companyId);
  assert.equal(persistedInvitation.status, "pending");
  assert.ok(persistedInvitation.tokenHash);

  const resetBytes = require("node:crypto").randomBytes(32).toString("hex");
  persistedInvitation.tokenHash =
    require("node:crypto").createHash("sha256").update(resetBytes).digest("hex");
  await persistedInvitation.save();

  const accepted = await http("/api/team/invitations/accept", null, {
    method: "POST",
    body: JSON.stringify({
      token: resetBytes,
      name: "Tenant A Executive",
      password: "executive-password",
    }),
  });
  assert.equal(accepted.status, 201);

  const executive = await http("/api/auth/login", null, {
    method: "POST",
    body: JSON.stringify({
      email: fixtureEmails[2],
      password: "executive-password",
    }),
  });
  assert.equal(executive.status, 200);

  const lead = await http("/api/leads", executive.body.data.token, {
    method: "POST",
    body: JSON.stringify({
      name: "Executive Lead",
      email: "tenant-exec-lead@dealpulse-test.invalid",
      phone: "+15550001021",
    }),
  });
  assert.equal(lead.status, 201);

  const forbiddenDelete = await http(`/api/leads/${lead.body.data._id}`, executive.body.data.token, {
    method: "DELETE",
  });
  assert.equal(forbiddenDelete.status, 403);

  const adminDelete = await http(`/api/leads/${lead.body.data._id}`, adminToken, {
    method: "DELETE",
  });
  assert.equal(adminDelete.status, 200);

  const deactivated = await http(`/api/team/members/${accepted.body.data.id}`, adminToken, {
    method: "PUT",
    body: JSON.stringify({ active: false }),
  });
  assert.equal(deactivated.status, 200);
  const inactiveLogin = await http("/api/auth/login", null, {
    method: "POST",
    body: JSON.stringify({
      email: fixtureEmails[2],
      password: "executive-password",
    }),
  });
  assert.equal(inactiveLogin.status, 403);

  const invitationStatus = await Invitation.findById(persistedInvitation._id);
  assert.equal(invitationStatus.status, "accepted");
});

test("real MongoDB persists password reset state and rejects old credentials", async () => {
  const registered = await http("/api/auth/register", null, {
    method: "POST",
    body: JSON.stringify({
      name: "Tenant Reset Admin",
      companyName: "Tenant Reset Integration",
      email: fixtureEmails[3],
      password: "old-reset-password",
    }),
  });
  assert.equal(registered.status, 201);
  companyBId = registered.body.data.user.companyId;

  const forgot = await http("/api/auth/forgot-password", null, {
    method: "POST",
    body: JSON.stringify({ email: fixtureEmails[3] }),
  });
  assert.equal(forgot.status, 200);

  const userBeforeReset = await User.findOne({ email: fixtureEmails[3] })
    .select("+passwordResetHash +passwordResetExpires");
  assert.ok(userBeforeReset.passwordResetHash);
  assert.ok(userBeforeReset.passwordResetExpires > new Date());

  const resetToken = require("node:crypto").randomBytes(32).toString("hex");
  userBeforeReset.passwordResetHash =
    require("node:crypto").createHash("sha256").update(resetToken).digest("hex");
  await userBeforeReset.save();

  const reset = await http("/api/auth/reset-password", null, {
    method: "POST",
    body: JSON.stringify({ token: resetToken, password: "new-reset-password" }),
  });
  assert.equal(reset.status, 200);

  const oldLogin = await http("/api/auth/login", null, {
    method: "POST",
    body: JSON.stringify({ email: fixtureEmails[3], password: "old-reset-password" }),
  });
  assert.equal(oldLogin.status, 401);

  const newLogin = await http("/api/auth/login", null, {
    method: "POST",
    body: JSON.stringify({ email: fixtureEmails[3], password: "new-reset-password" }),
  });
  assert.equal(newLogin.status, 200);

  const persistedUser = await User.findOne({ email: fixtureEmails[3] })
    .select("+passwordHash +passwordResetHash +passwordResetExpires");
  assert.equal(persistedUser.passwordResetHash, null);
  assert.equal(persistedUser.passwordResetExpires, null);
  assert.ok(persistedUser.passwordHash);
});
