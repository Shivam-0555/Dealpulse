const test = require("node:test");
const assert = require("node:assert/strict");

process.env.NODE_ENV = "test";
process.env.RATE_LIMIT_ENABLED = "false";
const previousApiKey = process.env.API_KEY;
process.env.API_KEY = "conversation-unit-test-api-key";

const Customer = require("../models/Customer");
const Lead = require("../models/Lead");
const Conversation = require("../models/Conversation");
const app = require("../app");

const customerId = "0000000000000000000000b1";
const leadId = "0000000000000000000000c1";
const records = new Map();
let nextId = 1;
let server;
let baseUrl;

const originalCustomerFindById = Customer.findById;
const originalCustomerFind = Customer.find;
const originalLeadFindById = Lead.findById;
const originalLeadFind = Lead.find;
const originalConversationCreate = Conversation.create;
const originalConversationFind = Conversation.find;
const originalConversationFindOne = Conversation.findOne;
const originalConversationFindById = Conversation.findById;
const originalConversationFindByIdAndUpdate = Conversation.findByIdAndUpdate;
const originalConversationFindByIdAndDelete = Conversation.findByIdAndDelete;
const originalConversationCountDocuments = Conversation.countDocuments;

test.before(async () => {
  Customer.findById = async (id) => id === customerId
    ? { _id: customerId, name: "CRM Customer", phone: "+15550000021", lead: leadId }
    : null;
  Customer.find = () => ({
    select() {
      return Promise.resolve([{ _id: customerId }]);
    },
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
  Conversation.findOne = () => ({
    populate() { return this; },
    then(resolve, reject) {
      try { resolve(null); } catch (error) { reject(error); }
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
