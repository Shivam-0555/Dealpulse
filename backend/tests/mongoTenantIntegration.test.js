const test = require("node:test");
const assert = require("node:assert/strict");

process.env.NODE_ENV = "test";
process.env.RATE_LIMIT_ENABLED = "false";
process.env.AUTH_LEGACY_BEARER = "true";
process.env.AUTH_RATE_LIMIT_MAX = "100";
process.env.CORS_ORIGINS = "http://localhost:3000";
process.env.JWT_SECRET = "mongo-integration-secret-at-least-32-characters";
process.env.AI_PROVIDER = "heuristic";
process.env.APP_URL = "http://localhost:3000";
process.env.PASSWORD_RESET_TTL_MINUTES = "30";
process.env.INVITATION_TTL_MINUTES = "60";
process.env.TELEGRAM_ENCRYPTION_KEY = "cd".repeat(32);

const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");
const crypto = require("node:crypto");
const connectDB = require("../config/db");
const app = require("../app");
const Company = require("../models/Company");
const CompanyRegistration = require("../models/CompanyRegistration");
const MembershipRequest = require("../models/MembershipRequest");
const User = require("../models/User");
const Lead = require("../models/Lead");
const Customer = require("../models/Customer");
const Conversation = require("../models/Conversation");
const FollowUp = require("../models/FollowUp");
const Invitation = require("../models/Invitation");
const AuthSession = require("../models/AuthSession");
const TelegramIntegration = require("../models/TelegramIntegration");
const TelegramUpdate = require("../models/TelegramUpdate");
const telegramService = require("../services/telegramService");
const { createSuperAdmin } = require("../scripts/bootstrapSuperAdmin");

let server;
let baseUrl;
let companyAId;
let companyBId;
let platformToken;

const fixtureEmails = [
  "tenant-a-admin@dealpulse-test.invalid",
  "tenant-b-admin@dealpulse-test.invalid",
  "tenant-a-exec@dealpulse-test.invalid",
  "tenant-reset@dealpulse-test.invalid",
  "tenant-session@dealpulse-test.invalid",
  "tenant-role-admin@dealpulse-test.invalid",
  "tenant-migration@dealpulse-test.invalid",
  "tenant-platform-admin@dealpulse-test.invalid",
  "tenant-directory-user@dealpulse-test.invalid",
  "tenant-company-a-owner@dealpulse-test.invalid",
  "tenant-company-b-owner@dealpulse-test.invalid",
  "tenant-rejected-owner@dealpulse-test.invalid",
];
const fixtureBusinessEmails = [
  "tenant-a-business@dealpulse-test.invalid",
  "tenant-b-business@dealpulse-test.invalid",
  "tenant-company-a-business@dealpulse-test.invalid",
  "tenant-company-b-business@dealpulse-test.invalid",
  "tenant-rejected-business@dealpulse-test.invalid",
  "tenant-session-business@dealpulse-test.invalid",
  "tenant-legacy-business@dealpulse-test.invalid",
  "tenant-role-business@dealpulse-test.invalid",
  "tenant-reset-business@dealpulse-test.invalid",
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

const mergeCookieJar = (cookieJar, setCookieHeaders) => {
  const cookies = new Map(
    String(cookieJar || "")
      .split(";")
      .map((item) => item.trim())
      .filter(Boolean)
      .map((item) => [item.slice(0, item.indexOf("=")), item.slice(item.indexOf("=") + 1)])
  );
  for (const header of setCookieHeaders) {
    const pair = header.split(";")[0];
    const separator = pair.indexOf("=");
    if (separator < 0) continue;
    const name = pair.slice(0, separator);
    const value = pair.slice(separator + 1);
    if (/Max-Age=0/i.test(header)) cookies.delete(name);
    else cookies.set(name, value);
  }
  return [...cookies.entries()].map(([name, value]) => `${name}=${value}`).join("; ");
};

const httpWithCookies = async (path, cookieJar = "", options = {}) => {
  const response = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(cookieJar ? { Cookie: cookieJar } : {}),
      ...(options.headers || {}),
    },
  });
  const setCookieHeaders = response.headers.getSetCookie?.() ||
    (response.headers.get("set-cookie") ? [response.headers.get("set-cookie")] : []);
  return {
    status: response.status,
    body: await response.json(),
    cookieJar: mergeCookieJar(cookieJar, setCookieHeaders),
    setCookieHeaders,
  };
};

const csrfHeader = (cookieJar) => {
  const cookie = cookieJar.split("; ").find((item) => item.startsWith("csrf_token="));
  return cookie ? { "X-CSRF-Token": decodeURIComponent(cookie.slice("csrf_token=".length)) } : {};
};

const submitCompanyRegistration = async ({ name, companyName, email, businessEmail, password }) => {
  const response = await http("/api/auth/company-register", null, {
    method: "POST",
    body: JSON.stringify({
      name,
      companyName,
      email,
      businessEmail,
      password,
      industry: "Professional Services",
      country: "United States",
      website: "https://example.test",
      phone: "+15550000000",
    }),
  });
  return response;
};

const approveCompanyRegistration = async (registrationId) =>
  http(`/api/platform/company-registrations/${registrationId}/approve`, platformToken, {
    method: "POST",
    body: JSON.stringify({}),
  });

const registerApprovedCompany = async ({ name, companyName, email, businessEmail, password }) => {
  const submitted = await submitCompanyRegistration({ name, companyName, email, businessEmail, password });
  assert.equal(submitted.status, 202);
  const approved = await approveCompanyRegistration(submitted.body.data.id);
  assert.equal(approved.status, 200);
  const login = await http("/api/auth/login", null, {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
  assert.equal(login.status, 200);
  return login;
};

const cleanupFixtures = async () => {
  if (!mongoose.connection.readyState) return;
  const users = await User.find({ email: { $in: fixtureEmails } }).select("_id companyId");
  const companyIds = [
    ...new Set([
      ...[companyAId, companyBId].filter(Boolean).map(String),
      ...users.map((user) => String(user.companyId || "")).filter(Boolean),
    ]),
  ];
  await Promise.all([
    CompanyRegistration.deleteMany({ ownerEmail: { $in: fixtureEmails } }),
    MembershipRequest.deleteMany({ userId: { $in: users.map((user) => user._id) } }),
    ...(companyIds.length
      ? [
          Lead.deleteMany({ companyId: { $in: companyIds } }),
          Customer.deleteMany({ companyId: { $in: companyIds } }),
          Conversation.deleteMany({ companyId: { $in: companyIds } }),
          FollowUp.deleteMany({ companyId: { $in: companyIds } }),
          Invitation.deleteMany({ companyId: { $in: companyIds } }),
        ]
      : []),
    Lead.deleteMany({ email: /tenant-|trace-/i }),
    Customer.deleteMany({ phone: { $in: fixturePhones } }),
    AuthSession.deleteMany({ userId: { $in: users.map((user) => user._id) } }),
    User.deleteMany({ _id: { $in: users.map((user) => user._id) } }),
    Company.deleteMany({ businessEmail: { $in: fixtureBusinessEmails } }),
    ...(companyIds.length ? [Company.deleteMany({ _id: { $in: companyIds } })] : []),
  ]);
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
    CompanyRegistration.createIndexes(),
    MembershipRequest.createIndexes(),
  ]);
  const platformAdmin = await createSuperAdmin({
    name: "Integration Platform Admin",
    email: fixtureEmails[7],
    password: "Platform-integration-password-123!",
  });
  platformToken = jwt.sign(
    { sub: String(platformAdmin._id), sessionVersion: platformAdmin.sessionVersion || 0 },
    process.env.JWT_SECRET,
    { expiresIn: "1h" }
  );
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  await cleanupFixtures();
  if (server) await new Promise((resolve) => server.close(resolve));
  await mongoose.disconnect();
});

test("company approval and user membership approval gate workspace access", async () => {
  const pendingCompany = await submitCompanyRegistration({
    name: "Company A Owner",
    companyName: "Membership Company A",
    email: fixtureEmails[9],
    businessEmail: fixtureBusinessEmails[2],
    password: "company-a-owner-password",
  });
  assert.equal(pendingCompany.status, 202);
  assert.equal(pendingCompany.body.data.status, "pending");
  assert.equal(await User.exists({ email: fixtureEmails[9] }), null);
  assert.equal(await Company.exists({ businessEmail: fixtureBusinessEmails[2] }), null);
  assert.equal((await http("/api/auth/login", null, {
    method: "POST",
    body: JSON.stringify({ email: fixtureEmails[9], password: "company-a-owner-password" }),
  })).status, 401);

  const duplicateCompany = await submitCompanyRegistration({
    name: "Company A Owner",
    companyName: "Membership Company A",
    email: fixtureEmails[9],
    businessEmail: fixtureBusinessEmails[2],
    password: "company-a-owner-password",
  });
  assert.equal(duplicateCompany.status, 409);

  const approvedCompany = await approveCompanyRegistration(pendingCompany.body.data.id);
  assert.equal(approvedCompany.status, 200);
  assert.equal(approvedCompany.body.data.emailDelivered, false);
  const companyAIdForMembership = String(approvedCompany.body.data.companyId);
  const ownerA = await http("/api/auth/login", null, {
    method: "POST",
    body: JSON.stringify({ email: fixtureEmails[9], password: "company-a-owner-password" }),
  });
  assert.equal(ownerA.status, 200);
  assert.equal(ownerA.body.data.user.role, "company_admin");
  assert.equal(ownerA.body.data.user.companyId, companyAIdForMembership);

  const companyBLogin = await registerApprovedCompany({
    name: "Company B Owner",
    companyName: "Membership Company B",
    email: fixtureEmails[10],
    businessEmail: fixtureBusinessEmails[3],
    password: "company-b-owner-password",
  });
  const companyBIdForMembership = String(companyBLogin.body.data.user.companyId);
  companyAId = companyAIdForMembership;
  companyBId = companyBIdForMembership;

  const ownerSpoof = await http("/api/auth/register", null, {
    method: "POST",
    body: JSON.stringify({
      name: "Spoofed Company Admin",
      email: fixtureEmails[8],
      password: "normal-user-password",
      role: "company_admin",
      companyId: companyAIdForMembership,
    }),
  });
  assert.equal(ownerSpoof.status, 400);
  const normalUser = await http("/api/auth/register", null, {
    method: "POST",
    body: JSON.stringify({
      name: "Directory User",
      email: fixtureEmails[8],
      password: "normal-user-password",
    }),
  });
  assert.equal(normalUser.status, 201);
  assert.equal(normalUser.body.data.user.role, "normal_user");
  assert.equal(normalUser.body.data.user.companyId, null);
  const userToken = normalUser.body.data.token;

  const unauthenticatedPlatform = await http("/api/platform/overview");
  assert.equal(unauthenticatedPlatform.status, 401);
  const userPlatform = await http("/api/platform/overview", userToken);
  assert.equal(userPlatform.status, 403);
  const userCrmBeforeApproval = await http("/api/leads", userToken);
  assert.equal(userCrmBeforeApproval.status, 403);

  const directory = await http("/api/directory/companies", userToken);
  assert.equal(directory.status, 200);
  assert.equal(directory.body.data.some((company) => String(company._id) === companyAIdForMembership), true);
  assert.equal(directory.body.data.some((company) => String(company._id) === companyBIdForMembership), true);
  const forgedJoin = await http(`/api/directory/companies/${companyAIdForMembership}/join`, userToken, {
    method: "POST",
    body: JSON.stringify({ companyId: companyBIdForMembership, role: "company_admin" }),
  });
  assert.equal(forgedJoin.status, 400);
  const joinRequest = await http(`/api/directory/companies/${companyAIdForMembership}/join`, userToken, {
    method: "POST",
    body: JSON.stringify({}),
  });
  assert.equal(joinRequest.status, 201);
  assert.equal(joinRequest.body.data.status, "pending");
  const duplicateJoin = await http(`/api/directory/companies/${companyAIdForMembership}/join`, userToken, {
    method: "POST",
    body: JSON.stringify({}),
  });
  assert.equal(duplicateJoin.status, 409);

  const tokenA = ownerA.body.data.token;
  const tokenB = companyBLogin.body.data.token;
  const requestsA = await http("/api/team/membership-requests", tokenA);
  const requestsB = await http("/api/team/membership-requests", tokenB);
  assert.equal(requestsA.status, 200);
  assert.equal(requestsA.body.data.length, 1);
  assert.equal(requestsB.status, 200);
  assert.equal(requestsB.body.data.length, 0);
  const crossCompanyApproval = await http(
    `/api/team/membership-requests/${joinRequest.body.data.id}/approve`,
    tokenB,
    { method: "POST", body: JSON.stringify({ role: "sales_executive" }) }
  );
  assert.equal(crossCompanyApproval.status, 404);
  const approvedMembership = await http(
    `/api/team/membership-requests/${joinRequest.body.data.id}/approve`,
    tokenA,
    { method: "POST", body: JSON.stringify({ role: "sales_executive" }) }
  );
  assert.equal(approvedMembership.status, 200);
  assert.equal(approvedMembership.body.data.member.role, "agent");

  const refreshedUser = await http("/api/auth/me", userToken);
  assert.equal(refreshedUser.status, 200);
  assert.equal(refreshedUser.body.data.companyId, companyAIdForMembership);
  assert.equal(refreshedUser.body.data.role, "agent");
  const history = await http("/api/directory/requests", userToken);
  assert.equal(history.body.data.find((item) => String(item.companyId._id) === companyAIdForMembership).status, "approved");

  const leadA = await http("/api/leads", tokenA, {
    method: "POST",
    body: JSON.stringify({
      name: "Assigned Company A Lead",
      phone: "+15550001051",
      assignedTo: approvedMembership.body.data.member.id,
    }),
  });
  assert.equal(leadA.status, 201);
  const leadB = await http("/api/leads", tokenB, {
    method: "POST",
    body: JSON.stringify({ name: "Company B Private Lead", phone: "+15550001052" }),
  });
  assert.equal(leadB.status, 201);
  const employeeLeadList = await http("/api/leads", userToken);
  assert.equal(employeeLeadList.body.data.some((lead) => String(lead._id) === String(leadA.body.data._id)), true);
  assert.equal(employeeLeadList.body.data.some((lead) => String(lead._id) === String(leadB.body.data._id)), false);
  assert.equal((await http(`/api/leads/${leadB.body.data._id}`, userToken)).status, 404);
  assert.equal((await http(`/api/leads/${leadB.body.data._id}`, userToken, {
    method: "PUT",
    body: JSON.stringify({ name: "Cross-company update" }),
  })).status, 404);
  assert.equal((await http(`/api/leads/${leadB.body.data._id}`, userToken, { method: "DELETE" })).status, 403);

  const rejectedCompany = await submitCompanyRegistration({
    name: "Rejected Owner",
    companyName: "Rejected Workspace",
    email: fixtureEmails[11],
    businessEmail: fixtureBusinessEmails[4],
    password: "rejected-owner-password",
  });
  assert.equal(rejectedCompany.status, 202);
  const rejection = await http(
    `/api/platform/company-registrations/${rejectedCompany.body.data.id}/reject`,
    platformToken,
    { method: "POST", body: JSON.stringify({ reason: "Unable to verify business information." }) }
  );
  assert.equal(rejection.status, 200);
  assert.equal(await User.exists({ email: fixtureEmails[11] }), null);
  assert.equal(await Company.exists({ businessEmail: fixtureBusinessEmails[4] }), null);

  const suspended = await http(`/api/platform/companies/${companyAIdForMembership}/status`, platformToken, {
    method: "PATCH",
    body: JSON.stringify({ status: "suspended" }),
  });
  assert.equal(suspended.status, 200);
  assert.equal((await http("/api/leads", tokenA)).status, 403);
  const reactivated = await http(`/api/platform/companies/${companyAIdForMembership}/status`, platformToken, {
    method: "PATCH",
    body: JSON.stringify({ status: "active" }),
  });
  assert.equal(reactivated.status, 200);
});

test("real MongoDB isolates two companies and enforces cross-company access", async () => {
  const registerA = await registerApprovedCompany({
    name: "Tenant A Admin",
    companyName: "Tenant A Integration",
    email: fixtureEmails[0],
    businessEmail: fixtureBusinessEmails[0],
    password: "tenant-a-password",
  });

  const registerB = await registerApprovedCompany({
    name: "Tenant B Admin",
    companyName: "Tenant B Integration",
    email: fixtureEmails[1],
    businessEmail: fixtureBusinessEmails[1],
    password: "tenant-b-password",
  });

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
  const analyticsA = await http("/api/analytics/dashboard", tokenA);
  const analyticsB = await http("/api/analytics/dashboard", tokenB);
  assert.equal(analyticsA.body.data.totalLeads, 1);
  assert.equal(analyticsB.body.data.totalLeads, 1);
  assert.equal(analyticsA.body.data.byStatus.find((item) => item._id === "New")?.count, 1);
  assert.equal(analyticsA.body.data.bySource.find((item) => item._id === "Referral")?.count, 1);
  assert.equal(analyticsA.body.data.trends.reduce((total, item) => total + item.count, 0), 1);
  assert.equal(analyticsA.body.data.upcomingFollowUps, 0);
  assert.equal(analyticsB.body.data.upcomingFollowUps, 1);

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

test("real MongoDB enforces recursive manager and employee assignment boundaries", async () => {
  const company = await Company.create({
    name: "Nested Access Integration",
    slug: `nested-access-${Date.now()}`,
  });
  const passwordHash = await bcrypt.hash("nested-access-password", 4);
  const rootManager = await User.create({
    name: "Root Manager",
    email: `nested-root-${Date.now()}@dealpulse-test.invalid`,
    passwordHash,
    role: "sales_manager",
    companyId: company._id,
  });
  const childManager = await User.create({
    name: "Child Manager",
    email: `nested-child-${Date.now()}@dealpulse-test.invalid`,
    passwordHash,
    role: "sales_manager",
    companyId: company._id,
    managerId: rootManager._id,
  });
  const employee = await User.create({
    name: "Nested Employee",
    email: `nested-employee-${Date.now()}@dealpulse-test.invalid`,
    passwordHash,
    role: "sales_executive",
    companyId: company._id,
    managerId: childManager._id,
  });
  const peer = await User.create({
    name: "Unrelated Employee",
    email: `nested-peer-${Date.now()}@dealpulse-test.invalid`,
    passwordHash,
    role: "sales_executive",
    companyId: company._id,
  });
  const admin = await User.create({
    name: "Hierarchy Admin",
    email: `nested-admin-${Date.now()}@dealpulse-test.invalid`,
    passwordHash,
    role: "company_admin",
    companyId: company._id,
  });
  const superAdmin = await createSuperAdmin({
    name: "Platform Admin",
    email: `nested-platform-${Date.now()}@dealpulse-test.invalid`,
    password: "Bootstrap-password-123!",
  });
  const testUserIds = [
    rootManager._id,
    childManager._id,
    employee._id,
    peer._id,
    admin._id,
    superAdmin._id,
  ];
  const tokenFor = (user) =>
    jwt.sign(
      {
        sub: String(user._id),
        role: user.role,
        companyId: user.companyId ? String(user.companyId) : null,
        sessionVersion: user.sessionVersion || 0,
      },
      process.env.JWT_SECRET,
      { expiresIn: "1h" }
    );
  const rootToken = tokenFor(rootManager);
  const employeeToken = tokenFor(employee);
  const peerToken = tokenFor(peer);
  const adminToken = tokenFor(admin);
  const superAdminToken = tokenFor(superAdmin);

  const employeeLead = await Lead.create({
    name: "Nested Assigned Lead",
    phone: "+15550002001",
    email: `nested-lead-${Date.now()}@dealpulse-test.invalid`,
    companyId: company._id,
    assignedTo: employee._id,
  });
  const peerLead = await Lead.create({
    name: "Peer Private Lead",
    phone: "+15550002002",
    companyId: company._id,
    assignedTo: peer._id,
  });
  const employeeCustomer = await Customer.create({
    name: "Nested Customer",
    phone: "+15550002003",
    companyId: company._id,
    lead: employeeLead._id,
    assignedTo: employee._id,
  });
  const peerCustomer = await Customer.create({
    name: "Peer Customer",
    phone: "+15550002004",
    companyId: company._id,
    lead: peerLead._id,
    assignedTo: peer._id,
  });
  const employeeConversation = await Conversation.create({
    companyId: company._id,
    customer: employeeCustomer._id,
    lead: employeeLead._id,
    assignedTo: employee._id,
  });
  const peerConversation = await Conversation.create({
    companyId: company._id,
    customer: peerCustomer._id,
    lead: peerLead._id,
    assignedTo: peer._id,
  });
  const employeeFollowUp = await FollowUp.create({
    companyId: company._id,
    lead: employeeLead._id,
    title: "Nested follow-up",
    dueAt: new Date(Date.now() + 60 * 60 * 1000),
  });
  const peerFollowUp = await FollowUp.create({
    companyId: company._id,
    lead: peerLead._id,
    title: "Peer follow-up",
    dueAt: new Date(Date.now() + 60 * 60 * 1000),
  });

  try {
    const rootLeadList = await http("/api/leads", rootToken);
    assert.equal(rootLeadList.body.data.some((lead) => String(lead._id) === String(employeeLead._id)), true);
    assert.equal(rootLeadList.body.data.some((lead) => String(lead._id) === String(peerLead._id)), false);
    assert.equal((await http(`/api/leads/${employeeLead._id}`, rootToken)).status, 200);
    assert.equal((await http(`/api/leads/${peerLead._id}`, rootToken)).status, 404);

    const employeeLeadList = await http("/api/leads", employeeToken);
    assert.equal(employeeLeadList.body.data.length, 1);
    assert.equal(String(employeeLeadList.body.data[0]._id), String(employeeLead._id));
    assert.equal((await http(`/api/leads/${peerLead._id}`, employeeToken)).status, 404);
    assert.equal((await http(`/api/leads/${employeeLead._id}`, peerToken)).status, 404);
    assert.equal((await http(`/api/leads/${employeeLead._id}`, employeeToken, {
      method: "PUT",
      body: JSON.stringify({ assignedTo: String(peer._id) }),
    })).status, 403);
    assert.equal((await http(`/api/leads/${employeeLead._id}`, employeeToken, {
      method: "DELETE",
    })).status, 403);

    const filteredPeerFollowUps = await http(
      `/api/follow-ups?view=upcoming&leadId=${peerLead._id}`,
      employeeToken
    );
    assert.deepEqual(filteredPeerFollowUps.body.data, []);
    assert.equal(String((await http(
      `/api/follow-ups?view=upcoming&leadId=${employeeLead._id}`,
      rootToken
    )).body.data[0]._id), String(employeeFollowUp._id));
    const managerAnalytics = await http("/api/analytics/dashboard", rootToken);
    assert.equal(managerAnalytics.body.data.totalLeads, 1);
    assert.equal(managerAnalytics.body.data.upcomingFollowUps, 1);
    assert.equal(managerAnalytics.body.data.byStatus.find((item) => item._id === "New")?.count, 1);
    assert.equal(managerAnalytics.body.data.trends.reduce((total, item) => total + item.count, 0), 1);

    const visibleCustomers = await http("/api/customers", rootToken);
    assert.equal(visibleCustomers.body.data.some((item) => String(item._id) === String(employeeCustomer._id)), true);
    assert.equal(visibleCustomers.body.data.some((item) => String(item._id) === String(peerCustomer._id)), false);
    assert.equal((await http(`/api/customers/${peerCustomer._id}`, rootToken)).status, 404);

    assert.equal((await http(`/api/whatsapp/conversations/${employeeConversation._id}`, rootToken)).status, 200);
    assert.equal((await http(`/api/whatsapp/conversations/${peerConversation._id}`, rootToken)).status, 404);
    assert.equal((await http(`/api/follow-ups/${peerFollowUp._id}`, rootToken, {
      method: "PUT",
      body: JSON.stringify({ title: "Unauthorized update" }),
    })).status, 404);

    const newLeadAssignedToNestedEmployee = await http("/api/leads", rootToken, {
      method: "POST",
      body: JSON.stringify({
        name: "Manager Assigned Nested Lead",
        phone: "+15550002005",
        assignedTo: String(employee._id),
      }),
    });
    assert.equal(newLeadAssignedToNestedEmployee.status, 201);

    const cycleAttempt = await http(`/api/team/members/${rootManager._id}`, adminToken, {
      method: "PUT",
      body: JSON.stringify({ managerId: String(childManager._id) }),
    });
    assert.equal(cycleAttempt.status, 400);
    const managerTeam = await http("/api/team", rootToken);
    assert.equal(managerTeam.status, 200);
    assert.equal(managerTeam.body.data.members.some((member) => String(member._id) === String(peer._id)), false);
    const managerRoleInvite = await http("/api/team/invitations", rootToken, {
      method: "POST",
      body: JSON.stringify({
        email: `manager-elevated-${Date.now()}@dealpulse-test.invalid`,
        role: "sales_manager",
      }),
    });
    assert.equal(managerRoleInvite.status, 403);
    const managerInvite = await http("/api/team/invitations", rootToken, {
      method: "POST",
      body: JSON.stringify({
        email: `manager-invite-${Date.now()}@dealpulse-test.invalid`,
        role: "sales_executive",
      }),
    });
    assert.equal(managerInvite.status, 201);
    const managerInvitation = await Invitation.findById(managerInvite.body.data.id);
    assert.equal(String(managerInvitation.invitedBy), String(rootManager._id));
    assert.equal(String(managerInvitation.managerId), String(rootManager._id));

    const superAdminCrmAccess = await http("/api/leads", superAdminToken);
    assert.equal(superAdminCrmAccess.status, 403);
    assert.equal((await http("/api/platform/overview", superAdminToken)).status, 200);
    assert.equal((await http("/api/platform/overview", adminToken)).status, 403);
    assert.equal((await http("/api/leads")).status, 401);
  } finally {
    await Promise.all([
      FollowUp.deleteMany({ _id: { $in: [employeeFollowUp._id, peerFollowUp._id] } }),
      Conversation.deleteMany({ _id: { $in: [employeeConversation._id, peerConversation._id] } }),
      Customer.deleteMany({ _id: { $in: [employeeCustomer._id, peerCustomer._id] } }),
      Lead.deleteMany({ companyId: company._id }),
      Invitation.deleteMany({ companyId: company._id }),
      User.deleteMany({ _id: { $in: testUserIds } }),
      Company.deleteOne({ _id: company._id }),
    ]);
  }
});

test("Telegram webhook verifies integration ownership and deduplicates persisted messages", async () => {
  const companyA = await Company.create({
    name: "Telegram A Integration",
    slug: `telegram-a-${Date.now()}`,
  });
  const companyB = await Company.create({
    name: "Telegram B Integration",
    slug: `telegram-b-${Date.now()}`,
  });
  const adminA = await User.create({
    name: "Telegram A Admin",
    email: `telegram-a-admin-${Date.now()}@dealpulse-test.invalid`,
    passwordHash: "test-hash-not-used-for-auth",
    companyId: companyA._id,
    role: "company_admin",
  });
  const adminB = await User.create({
    name: "Telegram B Admin",
    email: `telegram-b-admin-${Date.now()}@dealpulse-test.invalid`,
    passwordHash: "test-hash-not-used-for-auth",
    companyId: companyB._id,
    role: "company_admin",
  });
  const secretA = "telegram-secret-company-a";
  const secretB = "telegram-secret-company-b";
  const tokenA = "123456789:synthetic-company-a-bot-token";
  const tokenB = "987654321:synthetic-company-b-bot-token";
  const integrationA = await TelegramIntegration.create({
    companyId: companyA._id,
    createdBy: adminA._id,
    ...telegramService.encryptBotToken(tokenA),
    webhookSecretHash: crypto.createHash("sha256").update(secretA).digest("hex"),
    botUsername: "company_a_bot",
    status: "active",
  });
  const integrationB = await TelegramIntegration.create({
    companyId: companyB._id,
    createdBy: adminB._id,
    ...telegramService.encryptBotToken(tokenB),
    webhookSecretHash: crypto.createHash("sha256").update(secretB).digest("hex"),
    botUsername: "company_b_bot",
    status: "active",
  });
  const update = {
    update_id: Date.now(),
    message: {
      message_id: 17,
      chat: { id: 700001 },
      from: { id: 700001, first_name: "Test", last_name: "Contact" },
      text: "Telegram integration test",
    },
  };
  const options = (secret) => ({
    method: "POST",
    headers: { "X-Telegram-Bot-Api-Secret-Token": secret },
    body: JSON.stringify(update),
  });
  const tokenForAdmin = (admin) =>
    jwt.sign(
      {
        sub: String(admin._id),
        role: admin.role,
        companyId: String(admin.companyId),
        sessionVersion: 0,
      },
      process.env.JWT_SECRET,
      { expiresIn: "1h" }
    );
  let configuredIntegrationId;

  try {
    await Promise.all([
      TelegramIntegration.createIndexes(),
      TelegramUpdate.createIndexes(),
      Conversation.createIndexes(),
      Customer.createIndexes(),
    ]);
    const originalFetch = global.fetch;
    const previousWebhookBase = process.env.TELEGRAM_WEBHOOK_BASE_URL;
    const configuredBotToken = "333333333:synthetic-configured-bot-token";
    process.env.TELEGRAM_WEBHOOK_BASE_URL = "https://headplus.example";
    global.fetch = async (url, requestOptions) => {
      if (!String(url).startsWith("https://api.telegram.org/")) {
        return originalFetch(url, requestOptions);
      }
      if (String(url).endsWith("/getMe")) {
        return { ok: true, status: 200, json: async () => ({ ok: true, result: { username: "configured_bot" } }) };
      }
      assert.equal(String(url).endsWith("/setWebhook"), true);
      const webhookPayload = JSON.parse(requestOptions.body);
      assert.equal(webhookPayload.url.includes("/api/telegram/webhook/"), true);
      assert.equal(typeof webhookPayload.secret_token, "string");
      return { ok: true, status: 200, json: async () => ({ ok: true, result: true }) };
    };
    try {
      const configured = await http("/api/telegram/integrations", tokenForAdmin(adminB), {
        method: "POST",
        body: JSON.stringify({ botToken: configuredBotToken }),
      });
      assert.equal(configured.status, 201);
      assert.equal(configured.body.data.botUsername, "configured_bot");
      assert.equal(JSON.stringify(configured.body).includes(configuredBotToken), false);
      configuredIntegrationId = configured.body.data.id;
      const storedIntegration = await TelegramIntegration.findById(configuredIntegrationId)
        .select("+botTokenCiphertext +botTokenIv +botTokenTag");
      assert.notEqual(storedIntegration.botTokenCiphertext, configuredBotToken);
      assert.equal(telegramService.decryptBotToken(storedIntegration), configuredBotToken);

      const companyAIntegrations = await http("/api/telegram/integrations", tokenForAdmin(adminA));
      assert.equal(companyAIntegrations.status, 200);
      assert.deepEqual(companyAIntegrations.body.data.map((item) => String(item._id)), [String(integrationA._id)]);
      const crossCompanyActivate = await http(
        `/api/telegram/integrations/${integrationB._id}/activate`,
        tokenForAdmin(adminA),
        { method: "POST" }
      );
      assert.equal(crossCompanyActivate.status, 404);
    } finally {
      global.fetch = originalFetch;
      if (previousWebhookBase === undefined) delete process.env.TELEGRAM_WEBHOOK_BASE_URL;
      else process.env.TELEGRAM_WEBHOOK_BASE_URL = previousWebhookBase;
    }

    assert.equal((await http(
      `/api/telegram/webhook/${integrationB._id}`,
      null,
      options(secretA)
    )).status, 403);

    const accepted = await http(
      `/api/telegram/webhook/${integrationB._id}`,
      null,
      options(secretB)
    );
    assert.equal(accepted.status, 200);
    assert.equal(accepted.body.data.ignored, false);

    const persistedConversation = await Conversation.findById(accepted.body.data.conversationId);
    assert.equal(String(persistedConversation.companyId), String(companyB._id));
    assert.equal(String(persistedConversation.providerIntegrationId), String(integrationB._id));
    assert.equal(persistedConversation.provider, "telegram");
    assert.equal(persistedConversation.messages.length, 1);
    const persistedCustomer = await Customer.findById(accepted.body.data.customerId);
    assert.equal(String(persistedCustomer.companyId), String(companyB._id));
    assert.equal(persistedCustomer.providerCustomerId, "telegram:700001");

    const duplicate = await http(
      `/api/telegram/webhook/${integrationB._id}`,
      null,
      options(secretB)
    );
    assert.equal(duplicate.status, 200);
    assert.equal(duplicate.body.data.duplicate, true);
    assert.equal((await Conversation.findById(persistedConversation._id)).messages.length, 1);

    const originalOutboundFetch = global.fetch;
    global.fetch = async (url, requestOptions) => {
      if (!String(url).startsWith("https://api.telegram.org/")) {
        return originalOutboundFetch(url, requestOptions);
      }
      assert.equal(url, `https://api.telegram.org/bot${tokenB}/sendMessage`);
      assert.deepEqual(JSON.parse(requestOptions.body), {
        chat_id: "700001",
        text: "Outbound Telegram test",
      });
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, result: { message_id: 18 } }),
      };
    };
    try {
      const adminToken = jwt.sign(
        {
          sub: String(adminB._id),
          role: adminB.role,
          companyId: String(companyB._id),
          sessionVersion: 0,
        },
        process.env.JWT_SECRET,
        { expiresIn: "1h" }
      );
      const sent = await http(
        `/api/telegram/conversations/${persistedConversation._id}/messages`,
        adminToken,
        { method: "POST", body: JSON.stringify({ text: "Outbound Telegram test" }) }
      );
      assert.equal(sent.status, 201);
      assert.equal(sent.body.data.status, "sent");
      assert.equal(JSON.stringify(sent.body).includes(tokenB), false);
      assert.equal((await Conversation.findById(persistedConversation._id)).messages.length, 2);
    } finally {
      global.fetch = originalOutboundFetch;
    }

    const wrongCompanyMapping = await http(
      `/api/telegram/webhook/${integrationA._id}`,
      null,
      options(secretB)
    );
    assert.equal(wrongCompanyMapping.status, 403);
  } finally {
    await Promise.all([
      TelegramUpdate.deleteMany({ companyId: { $in: [companyA._id, companyB._id] } }),
      Conversation.deleteMany({ companyId: { $in: [companyA._id, companyB._id] } }),
      Customer.deleteMany({
        companyId: { $in: [companyA._id, companyB._id] },
        providerCustomerId: "telegram:700001",
      }),
      TelegramIntegration.deleteMany({ companyId: { $in: [companyA._id, companyB._id] } }),
      User.deleteMany({ _id: { $in: [adminA._id, adminB._id] } }),
      Company.deleteMany({ _id: { $in: [companyA._id, companyB._id] } }),
    ]);
  }
});

test("cookie sessions enforce CSRF, rotate refresh tokens, and revoke devices", async () => {
  const previousLegacyBearer = process.env.AUTH_LEGACY_BEARER;
  delete process.env.AUTH_LEGACY_BEARER;
  try {
    const submitted = await submitCompanyRegistration({
      name: "Session Integration",
      companyName: "Session Security Integration",
      email: fixtureEmails[4],
      businessEmail: fixtureBusinessEmails[5],
      password: "session-test-password",
    });
    assert.equal(submitted.status, 202);
    assert.equal(Boolean(await Company.exists({ businessEmail: fixtureBusinessEmails[5] })), false);
    const approved = await approveCompanyRegistration(submitted.body.data.id);
    assert.equal(approved.status, 200);
    const registration = await httpWithCookies("/api/auth/login", "", {
      method: "POST",
      body: JSON.stringify({
        email: fixtureEmails[4],
        password: "session-test-password",
      }),
    });
    assert.equal(registration.status, 200);
    assert.equal(registration.body.data.token, undefined);
    const accessCookie = registration.setCookieHeaders.find((item) => item.startsWith("access_token="));
    const refreshCookie = registration.setCookieHeaders.find((item) => item.startsWith("refresh_token="));
    const csrfCookie = registration.setCookieHeaders.find((item) => item.startsWith("csrf_token="));
    assert.match(accessCookie, /HttpOnly/i);
    assert.match(refreshCookie, /HttpOnly/i);
    assert.doesNotMatch(csrfCookie, /HttpOnly/i);

    const ownSession = await httpWithCookies("/api/auth/me", registration.cookieJar);
    assert.equal(ownSession.status, 200);
    const missingCsrf = await httpWithCookies("/api/leads", registration.cookieJar, {
      method: "POST",
      body: JSON.stringify({ name: "CSRF must fail", phone: "+15550004001" }),
    });
    assert.equal(missingCsrf.status, 403);
    const wrongOrigin = await httpWithCookies("/api/leads", registration.cookieJar, {
      method: "POST",
      headers: {
        ...csrfHeader(registration.cookieJar),
        Origin: "https://not-authorized.invalid",
      },
      body: JSON.stringify({ name: "Origin must fail", phone: "+15550004003" }),
    });
    assert.equal(wrongOrigin.status, 403);
    const createdLead = await httpWithCookies("/api/leads", registration.cookieJar, {
      method: "POST",
      headers: csrfHeader(registration.cookieJar),
      body: JSON.stringify({ name: "CSRF protected lead", phone: "+15550004002" }),
    });
    assert.equal(createdLead.status, 201);

    const oldRefreshCookie = registration.cookieJar
      .split("; ")
      .find((item) => item.startsWith("refresh_token="));
    const rotated = await httpWithCookies("/api/auth/refresh", registration.cookieJar, {
      method: "POST",
      headers: csrfHeader(registration.cookieJar),
    });
    assert.equal(rotated.status, 200);
    const newRefreshCookie = rotated.cookieJar
      .split("; ")
      .find((item) => item.startsWith("refresh_token="));
    assert.notEqual(newRefreshCookie, oldRefreshCookie);

    const replay = await httpWithCookies("/api/auth/refresh", registration.cookieJar, {
      method: "POST",
      headers: csrfHeader(registration.cookieJar),
    });
    assert.equal(replay.status, 401);
    assert.equal((await httpWithCookies("/api/auth/me", rotated.cookieJar)).status, 401);

    const firstLogin = await httpWithCookies("/api/auth/login", "", {
      method: "POST",
      body: JSON.stringify({ email: fixtureEmails[4], password: "session-test-password" }),
    });
    const secondLogin = await httpWithCookies("/api/auth/login", "", {
      method: "POST",
      body: JSON.stringify({ email: fixtureEmails[4], password: "session-test-password" }),
    });
    assert.equal(firstLogin.status, 200);
    assert.equal(secondLogin.status, 200);
    const sessionList = await httpWithCookies("/api/auth/sessions", firstLogin.cookieJar);
    assert.equal(sessionList.status, 200);
    assert.equal(sessionList.body.data.length, 2);
    const secondAccess = secondLogin.cookieJar
      .split("; ")
      .find((item) => item.startsWith("access_token="))
      .slice("access_token=".length);
    const secondSessionId = jwt.decode(secondAccess).sid;
    const revokeDevice = await httpWithCookies(`/api/auth/sessions/${secondSessionId}`, firstLogin.cookieJar, {
      method: "DELETE",
      headers: csrfHeader(firstLogin.cookieJar),
    });
    assert.equal(revokeDevice.status, 200);
    assert.equal((await httpWithCookies("/api/auth/me", secondLogin.cookieJar)).status, 401);

    const revokeAll = await httpWithCookies("/api/auth/sessions", firstLogin.cookieJar, {
      method: "DELETE",
      headers: csrfHeader(firstLogin.cookieJar),
    });
    assert.equal(revokeAll.status, 200);
    assert.equal((await httpWithCookies("/api/auth/me", firstLogin.cookieJar)).status, 401);
  } finally {
    if (previousLegacyBearer === undefined) delete process.env.AUTH_LEGACY_BEARER;
    else process.env.AUTH_LEGACY_BEARER = previousLegacyBearer;
  }
});

test("legacy bearer sessions migrate to HttpOnly cookie sessions", async () => {
  const registered = await registerApprovedCompany({
    name: "Legacy Migration",
    companyName: "Legacy Session Migration",
    email: fixtureEmails[6],
    businessEmail: fixtureBusinessEmails[6],
    password: "legacy-migration-password",
  });
  const user = await User.findOne({ email: fixtureEmails[6] });
  const legacyToken = jwt.sign(
    {
      sub: String(user._id),
      role: user.role,
      companyId: String(user.companyId),
      sessionVersion: user.sessionVersion || 0,
    },
    process.env.JWT_SECRET,
    { expiresIn: "1h" }
  );
  const migrated = await httpWithCookies("/api/auth/migrate-session", "", {
    method: "POST",
    headers: { Authorization: `Bearer ${legacyToken}` },
  });
  assert.equal(migrated.status, 200);
  assert.match(migrated.setCookieHeaders.find((item) => item.startsWith("access_token=")), /HttpOnly/i);
  assert.equal((await httpWithCookies("/api/auth/me", migrated.cookieJar)).status, 200);
});

test("real MongoDB verifies role permissions and invitation acceptance", async () => {
  const registered = await registerApprovedCompany({
    name: "Tenant Role Admin",
    companyName: "Tenant Role Integration",
    email: fixtureEmails[5],
    businessEmail: fixtureBusinessEmails[7],
    password: "role-admin-password",
  });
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
  const registered = await registerApprovedCompany({
    name: "Tenant Reset Admin",
    companyName: "Tenant Reset Integration",
    email: fixtureEmails[3],
    businessEmail: fixtureBusinessEmails[8],
    password: "old-reset-password",
  });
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
  assert.equal((await http("/api/auth/me", registered.body.data.token)).status, 401);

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
