const test = require("node:test");
const assert = require("node:assert/strict");

process.env.NODE_ENV = "test";
process.env.RATE_LIMIT_ENABLED = "false";
const previousApiKey = process.env.API_KEY;
process.env.API_KEY = "conversation-unit-test-api-key";

const Customer = require("../models/Customer");
const Lead = require("../models/Lead");
const Conversation = require("../models/Conversation");
const whatsappService = require("../services/whatsappService");
const { AppError } = require("../middleware/errorHandler");
const app = require("../app");

const customerId = "0000000000000000000000b1";
const leadId = "0000000000000000000000c1";
const records = new Map();
let nextId = 1;
let server;
let baseUrl;

const originalCustomerFindById = Customer.findById;
const originalCustomerFind = Customer.find;
const originalCustomerFindOneAndUpdate = Customer.findOneAndUpdate;
const originalLeadFindById = Lead.findById;
const originalLeadFind = Lead.find;
const originalConversationCreate = Conversation.create;
const originalConversationFind = Conversation.find;
const originalConversationFindOne = Conversation.findOne;
const originalConversationFindById = Conversation.findById;
const originalConversationFindByIdAndUpdate = Conversation.findByIdAndUpdate;
const originalConversationFindByIdAndDelete = Conversation.findByIdAndDelete;
const originalConversationCountDocuments = Conversation.countDocuments;
const originalSendWhatsAppMessage = whatsappService.sendWhatsAppMessage;

test.before(async () => {
  Customer.findById = async (id) => id === customerId
    ? { _id: customerId, name: "CRM Customer", phone: "+15550000021", lead: leadId }
    : null;
  Customer.find = () => ({
    select() {
      return Promise.resolve([{ _id: customerId }]);
    },
  });
  Customer.findOneAndUpdate = async ({ phone }, update) => ({
    _id: customerId,
    phone: update.$setOnInsert.phone || phone,
    name: update.$set.name,
  });
  Lead.findById = async (id) => id === leadId
    ? { _id: leadId, name: "Linked Lead", company: "CRM Company" }
    : null;
  Lead.find = () => ({
    select() {
      return Promise.resolve([{ _id: leadId }]);
    },
  });
  Conversation.create = async (values) => {
    const id = `0000000000000000000000d${String(nextId++).padStart(2, "0")}`;
    const record = {
      _id: id,
      customer: customerId,
      lead: leadId,
      subject: values.subject,
      status: values.status,
      channel: "crm",
      provider: "manual",
      messages: [],
      updatedAt: new Date(),
      createdAt: new Date(),
      async save() { records.set(this._id, this); return this; },
      async populate(field) {
        if (field === "customer") this.customer = { _id: customerId, name: "CRM Customer", phone: "+15550000021", lead: leadId };
        if (field === "lead") this.lead = { _id: leadId, name: "Linked Lead", company: "CRM Company" };
        return this;
      },
    };
    records.set(id, record);
    return record;
  };
  Conversation.findOne = (filter = {}) => ({
    populate() { return this; },
    then(resolve, reject) {
      try {
        const externalId = filter["messages.externalId"];
        const match = externalId
          ? [...records.values()].find((item) =>
              item.messages.some((message) => message.externalId === externalId)
            ) || null
          : null;
        resolve(match);
      } catch (error) { reject(error); }
    },
  });
  Conversation.find = (filter = {}) => {
    let matching = [...records.values()];
    if (filter.status?.$in) matching = matching.filter((item) => filter.status.$in.includes(item.status));
    if (filter.customer) matching = matching.filter((item) => String(item.customer) === String(filter.customer));
    const chain = {
      populate() { return chain; },
      sort() { return chain; },
      skip() { return chain; },
      limit(limit) { return Promise.resolve(matching.slice(0, limit)); },
    };
    return chain;
  };
  Conversation.findById = (id) => {
    const chain = {
      populate(field) {
        const record = records.get(id);
        if (record && field === "customer") record.customer = { _id: customerId, name: "CRM Customer", phone: "+15550000021", lead: leadId };
        if (record && field === "lead") record.lead = { _id: leadId, name: "Linked Lead", company: "CRM Company" };
        return chain;
      },
      then(resolve, reject) {
        try { resolve(records.get(id) || null); } catch (error) { reject(error); }
      },
    };
    return chain;
  };
  Conversation.findByIdAndUpdate = (id, updates) => {
    const record = records.get(id);
    if (record) Object.assign(record, updates);
    const chain = {
      populate(field) {
        if (record && field === "customer") record.customer = { _id: customerId, name: "CRM Customer", phone: "+15550000021", lead: leadId };
        if (record && field === "lead") record.lead = { _id: leadId, name: "Linked Lead", company: "CRM Company" };
        return chain;
      },
      then(resolve, reject) {
        try { resolve(record || null); } catch (error) { reject(error); }
      },
    };
    return chain;
  };
  Conversation.findByIdAndDelete = async (id) => {
    const record = records.get(id) || null;
    records.delete(id);
    return record;
  };
  Conversation.countDocuments = async (filter = {}) => {
    let matching = [...records.values()];
    if (filter.status?.$in) matching = matching.filter((item) => filter.status.$in.includes(item.status));
    return matching.length;
  };

  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  Customer.findById = originalCustomerFindById;
  Customer.find = originalCustomerFind;
  Lead.findById = originalLeadFindById;
  Lead.find = originalLeadFind;
  Conversation.create = originalConversationCreate;
  Conversation.find = originalConversationFind;
  Conversation.findOne = originalConversationFindOne;
  Conversation.findById = originalConversationFindById;
  Conversation.findByIdAndUpdate = originalConversationFindByIdAndUpdate;
  Conversation.findByIdAndDelete = originalConversationFindByIdAndDelete;
  Conversation.countDocuments = originalConversationCountDocuments;
  Customer.findOneAndUpdate = originalCustomerFindOneAndUpdate;
  whatsappService.sendWhatsAppMessage = originalSendWhatsAppMessage;
  if (previousApiKey === undefined) delete process.env.API_KEY;
  else process.env.API_KEY = previousApiKey;
});

const request = async (path, options = {}) => {
  const response = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      "x-api-key": "conversation-unit-test-api-key",
      ...(options.headers || {}),
    },
  });
  return { status: response.status, body: await response.json() };
};

test("Twilio send validates requests, stores accepted messages, and maps provider failures", async () => {
  const previous = {
    provider: process.env.WHATSAPP_PROVIDER,
    sid: process.env.TWILIO_ACCOUNT_SID,
    token: process.env.TWILIO_AUTH_TOKEN,
    number: process.env.TWILIO_WHATSAPP_NUMBER,
    webhookUrl: process.env.TWILIO_WEBHOOK_URL,
    timeout: process.env.WHATSAPP_TIMEOUT_MS,
  };
  process.env.WHATSAPP_PROVIDER = "twilio";
  process.env.TWILIO_ACCOUNT_SID = "ACtest-account";
  process.env.TWILIO_AUTH_TOKEN = "test-auth-token";
  process.env.TWILIO_WHATSAPP_NUMBER = "whatsapp:+14155238886";
  process.env.TWILIO_WEBHOOK_URL = "https://public.example.test/api/whatsapp/webhook";
  process.env.WHATSAPP_TIMEOUT_MS = "4321";

  let sendCalls = 0;
  whatsappService.sendWhatsAppMessage = async ({ to, text }) => {
    sendCalls += 1;
    return { data: { sid: "SM-test-message", id: "SM-test-message", status: "queued", to, body: text } };
  };

  try {
    const configStatus = await request("/api/whatsapp/status");
    assert.equal(configStatus.status, 200);
    assert.equal(configStatus.body.data.provider, "twilio");
    assert.equal(configStatus.body.data.outbound.configured, true);
    assert.equal(configStatus.body.data.webhook.configured, true);
    assert.equal(JSON.stringify(configStatus.body).includes("test-auth-token"), false);

    let twilioOptions;
    let twilioClientOptions;
    const twilioResponse = await originalSendWhatsAppMessage(
      { to: "+15550000021", text: "Mocked SDK send" },
      {
        twilioClientFactory: (sid, token, options) => {
          twilioClientOptions = options;
          return {
            messages: {
              create: async (messageOptions) => {
                twilioOptions = messageOptions;
                return {
                  sid: "SM-sdk-test",
                  status: "queued",
                  from: messageOptions.from,
                  to: messageOptions.to,
                  body: messageOptions.body,
                };
              },
            },
          };
        },
      }
    );
    assert.deepEqual(twilioClientOptions, { timeout: 4321 });
    assert.equal(twilioOptions.from, "whatsapp:+14155238886");
    assert.equal(twilioOptions.to, "whatsapp:+15550000021");
    assert.equal(twilioOptions.body, "Mocked SDK send");
    assert.equal(twilioOptions.statusCallback, process.env.TWILIO_WEBHOOK_URL);
    assert.equal(twilioResponse.data.sid, "SM-sdk-test");

    await assert.rejects(
      originalSendWhatsAppMessage(
        { to: "+15550000021", text: "Provider error" },
        {
          twilioClientFactory: () => ({
            messages: {
              create: async () => {
                throw Object.assign(new Error("provider failure"), { code: 63016, status: 400 });
              },
            },
          }),
        }
      ),
      (error) =>
        error.statusCode === 502 &&
        error.code === "WHATSAPP_PROVIDER_ERROR" &&
        error.details.providerCode === 63016 &&
        error.details.upstreamStatus === 400
    );

    const invalid = await request("/api/whatsapp/send", {
      method: "POST",
      body: JSON.stringify({ to: "+15550000021" }),
    });
    assert.equal(invalid.status, 400);
    assert.equal(sendCalls, 0);

    const missingConversation = await request("/api/whatsapp/send", {
      method: "POST",
      body: JSON.stringify({
        to: "+15550000021",
        text: "This must not be sent",
        conversationId: "000000000000000000000000",
      }),
    });
    assert.equal(missingConversation.status, 404);
    assert.equal(missingConversation.body.code, "CONVERSATION_NOT_FOUND");
    assert.equal(sendCalls, 0);

    const created = await request("/api/whatsapp/conversations", {
      method: "POST",
      body: JSON.stringify({ customerId, leadId, subject: "Twilio sandbox test" }),
    });
    assert.equal(created.status, 201);
    const conversationId = created.body.data._id;
    records.get(conversationId).customer = customerId;

    const sent = await request("/api/whatsapp/send", {
      method: "POST",
      body: JSON.stringify({
        to: "+15550000021",
        text: "Mocked sandbox message",
        customerId,
        conversationId,
      }),
    });
    assert.equal(sent.status, 200);
    assert.equal(sent.body.data.conversation.messages[0].externalId, "SM-test-message");
    assert.equal(sent.body.data.conversation.messages[0].status, "queued");
    assert.equal(sent.body.data.conversation.provider, "twilio");
    assert.equal(sendCalls, 1);
    records.get(conversationId).customer = customerId;

    whatsappService.sendWhatsAppMessage = async () => {
      throw new AppError(
        "WhatsApp provider could not accept the message",
        502,
        "WHATSAPP_PROVIDER_ERROR",
        { provider: "twilio", providerCode: 63016 }
      );
    };
    const failed = await request("/api/whatsapp/send", {
      method: "POST",
      body: JSON.stringify({
        to: "+15550000021",
        text: "Mocked provider failure",
        customerId,
        conversationId,
      }),
    });
    assert.equal(failed.status, 502);
    assert.equal(failed.body.code, "WHATSAPP_PROVIDER_ERROR");
    assert.equal(failed.body.details.providerCode, 63016);
    assert.equal(records.get(conversationId).messages.length, 1);
  } finally {
    whatsappService.sendWhatsAppMessage = originalSendWhatsAppMessage;
    for (const [key, value] of Object.entries(previous)) {
      const envKey = {
        provider: "WHATSAPP_PROVIDER",
        sid: "TWILIO_ACCOUNT_SID",
        token: "TWILIO_AUTH_TOKEN",
        number: "TWILIO_WHATSAPP_NUMBER",
        webhookUrl: "TWILIO_WEBHOOK_URL",
        timeout: "WHATSAPP_TIMEOUT_MS",
      }[key];
      if (value === undefined) delete process.env[envKey];
      else process.env[envKey] = value;
    }
  }
});

test("Twilio webhook validates signatures and stores inbound messages and statuses", async () => {
  const twilio = require("twilio");
  const previous = {
    provider: process.env.WHATSAPP_PROVIDER,
    token: process.env.TWILIO_AUTH_TOKEN,
    webhookUrl: process.env.TWILIO_WEBHOOK_URL,
  };
  const authToken = "twilio-webhook-test-token";
  const webhookUrl = "https://public.example.test/api/whatsapp/webhook";
  process.env.WHATSAPP_PROVIDER = "twilio";
  process.env.TWILIO_AUTH_TOKEN = authToken;
  process.env.TWILIO_WEBHOOK_URL = webhookUrl;

  const postWebhook = async (fields, signature) => {
    const form = new URLSearchParams(fields);
    return request("/api/whatsapp/webhook", {
      method: "POST",
      body: form.toString(),
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "X-Twilio-Signature": signature,
      },
    });
  };
  const makeSignature = (fields) =>
    twilio.getExpectedTwilioSignature(authToken, webhookUrl, fields);

  try {
    const incoming = {
      AccountSid: "ACtest-account",
      From: "whatsapp:+15550000022",
      To: "whatsapp:+14155238886",
      MessageSid: "SM-inbound-test",
      ProfileName: "Sandbox Customer",
      Body: "Hello from the sandbox",
    };
    const invalid = await postWebhook(incoming, "invalid-signature");
    assert.equal(invalid.status, 403);

    const accepted = await postWebhook(incoming, makeSignature(incoming));
    assert.equal(accepted.status, 200);
    const conversation = records.get(accepted.body.data.conversationId);
    assert.equal(conversation.provider, "twilio");
    assert.equal(conversation.messages[0].text, "Hello from the sandbox");
    assert.equal(conversation.messages[0].externalId, "SM-inbound-test");

    const statusFields = {
      AccountSid: "ACtest-account",
      MessageSid: "SM-inbound-test",
      MessageStatus: "delivered",
    };
    const status = await postWebhook(statusFields, makeSignature(statusFields));
    assert.equal(status.status, 200);
    assert.equal(status.body.data.status, "delivered");
    assert.equal(conversation.messages[0].status, "delivered");
  } finally {
    if (previous.provider === undefined) delete process.env.WHATSAPP_PROVIDER;
    else process.env.WHATSAPP_PROVIDER = previous.provider;
    if (previous.token === undefined) delete process.env.TWILIO_AUTH_TOKEN;
    else process.env.TWILIO_AUTH_TOKEN = previous.token;
    if (previous.webhookUrl === undefined) delete process.env.TWILIO_WEBHOOK_URL;
    else process.env.TWILIO_WEBHOOK_URL = previous.webhookUrl;
  }
});

test("WhatsApp status reports configuration without exposing credentials", async () => {
  const previous = {
    apiUrl: process.env.WHATSAPP_API_URL,
    apiToken: process.env.WHATSAPP_API_TOKEN,
    provider: process.env.WHATSAPP_PROVIDER,
    verifyToken: process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN,
    appSecret: process.env.WHATSAPP_APP_SECRET,
  };
  process.env.WHATSAPP_API_URL = "https://graph.facebook.com/vXX.X/phone-id/messages";
  process.env.WHATSAPP_API_TOKEN = "test-token-value";
  process.env.WHATSAPP_PROVIDER = "meta";
  process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN = "test-verify-value";
  process.env.WHATSAPP_APP_SECRET = "test-app-secret";

  try {
    const status = await request("/api/whatsapp/status");
    assert.equal(status.status, 200);
    assert.equal(status.body.data.provider, "meta");
    assert.equal(status.body.data.outbound.configured, true);
    assert.deepEqual(status.body.data.outbound.missing, []);
    assert.equal(status.body.data.webhook.configured, true);
    assert.equal(status.body.data.webhook.signatureVerificationEnabled, true);
    assert.equal(JSON.stringify(status.body).includes("test-token-value"), false);
    assert.equal(JSON.stringify(status.body).includes("test-app-secret"), false);
  } finally {
    if (previous.apiUrl === undefined) delete process.env.WHATSAPP_API_URL;
    else process.env.WHATSAPP_API_URL = previous.apiUrl;
    if (previous.apiToken === undefined) delete process.env.WHATSAPP_API_TOKEN;
    else process.env.WHATSAPP_API_TOKEN = previous.apiToken;
    if (previous.provider === undefined) delete process.env.WHATSAPP_PROVIDER;
    else process.env.WHATSAPP_PROVIDER = previous.provider;
    if (previous.verifyToken === undefined) delete process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN;
    else process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN = previous.verifyToken;
    if (previous.appSecret === undefined) delete process.env.WHATSAPP_APP_SECRET;
    else process.env.WHATSAPP_APP_SECRET = previous.appSecret;
  }
});

test("WhatsApp status lists missing outbound and webhook configuration", async () => {
  const previous = {
    apiUrl: process.env.WHATSAPP_API_URL,
    apiToken: process.env.WHATSAPP_API_TOKEN,
    verifyToken: process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN,
  };
  delete process.env.WHATSAPP_API_URL;
  delete process.env.WHATSAPP_API_TOKEN;
  delete process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN;

  try {
    const status = await request("/api/whatsapp/status");
    assert.equal(status.status, 200);
    assert.equal(status.body.data.outbound.configured, false);
    assert.deepEqual(status.body.data.outbound.missing, [
      "WHATSAPP_API_URL",
      "WHATSAPP_API_TOKEN",
    ]);
    assert.equal(status.body.data.webhook.configured, false);
    assert.deepEqual(status.body.data.webhook.missing, [
      "WHATSAPP_WEBHOOK_VERIFY_TOKEN",
    ]);
  } finally {
    if (previous.apiUrl === undefined) delete process.env.WHATSAPP_API_URL;
    else process.env.WHATSAPP_API_URL = previous.apiUrl;
    if (previous.apiToken === undefined) delete process.env.WHATSAPP_API_TOKEN;
    else process.env.WHATSAPP_API_TOKEN = previous.apiToken;
    if (previous.verifyToken === undefined) delete process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN;
    else process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN = previous.verifyToken;
  }
});

test("CRM conversations support create, manual messages, status, history, filtering, and delete", async () => {
  const created = await request("/api/whatsapp/conversations", {
    method: "POST",
    body: JSON.stringify({
      customerId,
      leadId,
      subject: "Product evaluation",
      status: "Open",
    }),
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.data.customer.name, "CRM Customer");
  assert.equal(created.body.data.lead.name, "Linked Lead");
  const conversationId = created.body.data._id;

  const previousApiUrl = process.env.WHATSAPP_API_URL;
  const previousApiToken = process.env.WHATSAPP_API_TOKEN;
  delete process.env.WHATSAPP_API_URL;
  delete process.env.WHATSAPP_API_TOKEN;
  records.get(conversationId).customer = customerId;
  try {
    const notConfigured = await request("/api/whatsapp/send", {
      method: "POST",
      body: JSON.stringify({
        to: "+15550000021",
        text: "This must not be sent",
        conversationId,
      }),
    });
    assert.equal(notConfigured.status, 503);
    assert.equal(notConfigured.body.code, "INTEGRATION_NOT_CONFIGURED");
    assert.deepEqual(notConfigured.body.details.missing, [
      "WHATSAPP_API_URL",
      "WHATSAPP_API_TOKEN",
    ]);
  } finally {
    if (previousApiUrl === undefined) delete process.env.WHATSAPP_API_URL;
    else process.env.WHATSAPP_API_URL = previousApiUrl;
    if (previousApiToken === undefined) delete process.env.WHATSAPP_API_TOKEN;
    else process.env.WHATSAPP_API_TOKEN = previousApiToken;
  }

  const message = await request(`/api/whatsapp/conversations/${conversationId}/messages`, {
    method: "POST",
    body: JSON.stringify({ text: "Following up on the evaluation." }),
  });
  assert.equal(message.status, 201);
  assert.equal(message.body.data.messages.length, 1);
  assert.equal(message.body.data.messages[0].direction, "outbound");
  assert.equal(message.body.data.messages[0].status, "manual");

  const detail = await request(`/api/whatsapp/conversations/${conversationId}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.body.data.messages[0].text, "Following up on the evaluation.");

  const statusUpdated = await request(`/api/whatsapp/conversations/${conversationId}`, {
    method: "PUT",
    body: JSON.stringify({ status: "Pending" }),
  });
  assert.equal(statusUpdated.status, 200);
  assert.equal(statusUpdated.body.data.status, "Pending");

  const filtered = await request("/api/whatsapp/conversations?status=Pending");
  assert.equal(filtered.status, 200);
  assert.equal(filtered.body.data.length, 1);

  const invalidStatus = await request(`/api/whatsapp/conversations/${conversationId}`, {
    method: "PUT",
    body: JSON.stringify({ status: "Archived" }),
  });
  assert.equal(invalidStatus.status, 400);

  const deleted = await request(`/api/whatsapp/conversations/${conversationId}`, { method: "DELETE" });
  assert.equal(deleted.status, 200);
  const missing = await request(`/api/whatsapp/conversations/${conversationId}`);
  assert.equal(missing.status, 404);
});
