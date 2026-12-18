const test = require("node:test");
const assert = require("node:assert/strict");

process.env.NODE_ENV = "test";
process.env.RATE_LIMIT_ENABLED = "false";
const previousApiKey = process.env.API_KEY;
process.env.API_KEY = "follow-up-unit-test-api-key";

const Lead = require("../models/Lead");
const FollowUp = require("../models/FollowUp");
const app = require("../app");

const leadId = "0000000000000000000000a1";
const originalLeadFindById = Lead.findById;
const originalFollowUpCreate = FollowUp.create;
const originalFollowUpFind = FollowUp.find;
const originalFollowUpFindById = FollowUp.findById;
const originalFollowUpFindByIdAndDelete = FollowUp.findByIdAndDelete;
const originalFollowUpCountDocuments = FollowUp.countDocuments;
const records = new Map();
let nextRecordId = 1;
let server;
let baseUrl;

const makeRecord = (values) => ({
  ...values,
  async save() {
    this.updatedAt = new Date();
    records.set(this._id, this);
    return this;
  },
  toObject() {
    return { ...this };
  },
});

const populateLead = (record) => ({
  ...record,
  lead: { _id: record.lead, name: "Follow-up Test Lead", email: "followup@example.invalid" },
  toObject() {
    return { ...this };
  },
});

test.before(async () => {
  Lead.findById = async (id) => id === leadId
    ? { _id: leadId, name: "Follow-up Test Lead" }
    : null;
  FollowUp.create = async (values) => {
    const id = `0000000000000000000000${String(nextRecordId++).padStart(2, "0")}`;
    const record = makeRecord({
      _id: id,
      ...values,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    records.set(id, record);
    return record;
  };
  FollowUp.find = (filter) => {
    const matching = [...records.values()].filter((record) => {
      if (filter.status && record.status !== filter.status) return false;
      if (filter.lead && record.lead !== filter.lead) return false;
      if (filter.dueAt?.$gte && record.dueAt < filter.dueAt.$gte) return false;
      if (filter.dueAt?.$lt && record.dueAt >= filter.dueAt.$lt) return false;
      return true;
    });
    return {
      populate() { return this; },
      sort(sort) {
        const [field, direction] = Object.entries(sort)[0];
        matching.sort((left, right) =>
          (left[field] > right[field] ? 1 : left[field] < right[field] ? -1 : 0) * direction
        );
        return Promise.resolve(matching.map(populateLead));
      },
    };
  };
  FollowUp.findById = async (id) => records.get(id) || null;
  FollowUp.findByIdAndDelete = async (id) => {
    const record = records.get(id) || null;
    records.delete(id);
    return record;
  };
  FollowUp.countDocuments = async (filter) =>
    [...records.values()].filter((record) => {
      if (filter.status && record.status !== filter.status) return false;
      if (filter.dueAt?.$gte && record.dueAt < filter.dueAt.$gte) return false;
      if (filter.dueAt?.$lt && record.dueAt >= filter.dueAt.$lt) return false;
      return true;
    }).length;

  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  Lead.findById = originalLeadFindById;
  FollowUp.create = originalFollowUpCreate;
  FollowUp.find = originalFollowUpFind;
  FollowUp.findById = originalFollowUpFindById;
  FollowUp.findByIdAndDelete = originalFollowUpFindByIdAndDelete;
  FollowUp.countDocuments = originalFollowUpCountDocuments;
  if (previousApiKey === undefined) delete process.env.API_KEY;
  else process.env.API_KEY = previousApiKey;
});

const request = async (path, options = {}) => {
  const response = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      "x-api-key": "follow-up-unit-test-api-key",
      ...(options.headers || {}),
    },
  });
  return { status: response.status, body: await response.json() };
};

test("authenticated follow-up APIs create, edit, classify, retain history, and delete records", async () => {
  const anonymous = await request("/api/follow-ups", {
    headers: { "x-api-key": "" },
  });
  assert.equal(anonymous.status, 401);

  const unknownLead = await request("/api/follow-ups", {
    method: "POST",
    body: JSON.stringify({
      leadId: "0000000000000000000000ff",
      title: "Unknown lead follow-up",
      dueAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    }),
  });
  assert.equal(unknownLead.status, 404);

  const futureDueAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const created = await request("/api/follow-ups", {
    method: "POST",
    body: JSON.stringify({
      leadId,
      title: "Call about the proposal",
      notes: "Confirm the next step.",
      dueAt: futureDueAt,
    }),
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.data.status, "Pending");
  assert.equal(created.body.data.title, "Call about the proposal");
  const followUpId = created.body.data._id;

  const upcoming = await request(`/api/follow-ups?view=upcoming&leadId=${leadId}`);
  assert.equal(upcoming.status, 200);
  assert.equal(upcoming.body.data.length, 1);
  assert.equal(upcoming.body.data[0].lead.name, "Follow-up Test Lead");

  const pastDueAt = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const updated = await request(`/api/follow-ups/${followUpId}`, {
    method: "PUT",
    body: JSON.stringify({ title: "Follow up on the proposal", dueAt: pastDueAt }),
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.data.status, "Overdue");

  const overdue = await request(`/api/follow-ups?view=overdue&leadId=${leadId}`);
  assert.equal(overdue.status, 200);
  assert.equal(overdue.body.data[0]._id, followUpId);
  assert.equal(overdue.body.data[0].status, "Overdue");

  const completed = await request(`/api/follow-ups/${followUpId}`, {
    method: "PUT",
    body: JSON.stringify({ status: "Completed" }),
  });
  assert.equal(completed.status, 200);
  assert.equal(completed.body.data.status, "Completed");
  assert.ok(completed.body.data.completedAt);

  const history = await request(`/api/follow-ups?view=history&leadId=${leadId}`);
  assert.equal(history.status, 200);
  assert.equal(history.body.data.length, 1);
  assert.equal(history.body.data[0]._id, followUpId);

  const rejectedOverdueInput = await request(`/api/follow-ups/${followUpId}`, {
    method: "PUT",
    body: JSON.stringify({ status: "Overdue" }),
  });
  assert.equal(rejectedOverdueInput.status, 400);

  const deleted = await request(`/api/follow-ups/${followUpId}`, { method: "DELETE" });
  assert.equal(deleted.status, 200);
  const emptyHistory = await request(`/api/follow-ups?view=history&leadId=${leadId}`);
  assert.deepEqual(emptyHistory.body.data, []);
});
