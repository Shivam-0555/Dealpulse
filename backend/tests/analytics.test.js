const test = require("node:test");
const assert = require("node:assert/strict");

process.env.NODE_ENV = "test";
process.env.RATE_LIMIT_ENABLED = "false";
const previousApiKey = process.env.API_KEY;
process.env.API_KEY = "analytics-unit-test-api-key";

const Lead = require("../models/Lead");
const FollowUp = require("../models/FollowUp");
const app = require("../app");

const originalCountDocuments = Lead.countDocuments;
const originalAggregate = Lead.aggregate;
const originalFollowUpCountDocuments = FollowUp.countDocuments;
let server;
let baseUrl;
let countQueries;
let aggregateQueries;

test.before(async () => {
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  Lead.countDocuments = originalCountDocuments;
  Lead.aggregate = originalAggregate;
  FollowUp.countDocuments = originalFollowUpCountDocuments;
  if (previousApiKey === undefined) delete process.env.API_KEY;
  else process.env.API_KEY = previousApiKey;
});

const requestAnalytics = async (query = "") => {
  const response = await fetch(`${baseUrl}/api/analytics/dashboard${query}`, {
    headers: { "x-api-key": "analytics-unit-test-api-key" },
  });
  return { status: response.status, body: await response.json() };
};

const installAnalyticsFixtures = () => {
  countQueries = [];
  aggregateQueries = [];
  Lead.countDocuments = async (filter = {}) => {
    countQueries.push(filter);
    if (filter.status === "Converted") return 1;
    if (filter.status === "Qualified") return 2;
    if (
      filter.createdAt?.$gte?.toISOString() === "2026-06-01T00:00:00.000Z"
    ) return 4;
    return 7;
  };
  Lead.aggregate = async (pipeline) => {
    aggregateQueries.push(pipeline);
    if (pipeline.some((stage) => stage.$bucket)) {
      return [
        { _id: 0, count: 1 },
        { _id: 40, count: 2 },
        { _id: 70, count: 1 },
      ];
    }

    const group = pipeline.find((stage) => stage.$group)?.$group;
    if (group?._id === "$status") {
      return [
        { _id: "New", count: 1 },
        { _id: "Qualified", count: 2 },
        { _id: "Converted", count: 1 },
      ];
    }
    if (group?._id === "$source") return [{ _id: "Referral", count: 4 }];
    if (group?._id === "$qualification") {
      return [
        { _id: "Hot", count: 1 },
        { _id: "Warm", count: 1 },
        { _id: "Cold", count: 2 },
      ];
    }
    if (group?._id?.$dateToString) return [{ _id: "2026-06-02", count: 2 }];
    return [];
  };
  FollowUp.countDocuments = async (filter) =>
    filter.dueAt.$gte ? 3 : 1;
};

test("date-filtered analytics scope Mongo queries and calculate conversion by the selected cohort", async () => {
  installAnalyticsFixtures();
  const { status, body } = await requestAnalytics(
    "?startDate=2026-06-01&endDate=2026-06-03"
  );

  assert.equal(status, 200);
  assert.equal(body.data.totalLeads, 4);
  assert.equal(body.data.convertedLeads, 1);
  assert.equal(body.data.qualifiedLeads, 2);
  assert.equal(body.data.upcomingFollowUps, 3);
  assert.equal(body.data.overdueFollowUps, 1);
  assert.equal(body.data.conversionRate, 25);
  assert.deepEqual(body.data.dateRange, {
    startDate: "2026-06-01",
    endDate: "2026-06-03",
  });
  assert.deepEqual(body.data.trends, [
    { _id: "2026-06-01", count: 0 },
    { _id: "2026-06-02", count: 2 },
    { _id: "2026-06-03", count: 0 },
  ]);
  assert.deepEqual(
    countQueries.find((filter) => filter.status === "Qualified"),
    {
      createdAt: {
        $gte: new Date("2026-06-01T00:00:00.000Z"),
        $lt: new Date("2026-06-04T00:00:00.000Z"),
      },
      status: "Qualified",
    }
  );
  assert.ok(aggregateQueries.every((pipeline) =>
    pipeline[0].$match?.createdAt?.$gte?.toISOString() === "2026-06-01T00:00:00.000Z" &&
    pipeline[0].$match?.createdAt?.$lt?.toISOString() === "2026-06-04T00:00:00.000Z"
  ));
});

test("unfiltered dashboard analytics keep the all-time metrics and 30 UTC trend days", async () => {
  installAnalyticsFixtures();
  const { status, body } = await requestAnalytics();
  const today = new Date().toISOString().slice(0, 10);
  const firstDay = new Date(`${today}T00:00:00.000Z`);
  firstDay.setUTCDate(firstDay.getUTCDate() - 29);

  assert.equal(status, 200);
  assert.equal(body.data.totalLeads, 7);
  assert.equal(body.data.qualifiedLeads, 2);
  assert.equal(body.data.upcomingFollowUps, 3);
  assert.equal(body.data.overdueFollowUps, 1);
  assert.equal(body.data.dateRange, null);
  assert.equal(body.data.trends.length, 30);
  assert.equal(body.data.trends[0]._id, firstDay.toISOString().slice(0, 10));
  assert.equal(body.data.trends[29]._id, today);
  assert.deepEqual(
    aggregateQueries.find((pipeline) => pipeline.some((stage) => stage.$group?._id === "$status")),
    [{ $group: { _id: "$status", count: { $sum: 1 } } }]
  );
});

test("analytics rejects incomplete, invalid, reversed, and excessive date ranges", async () => {
  installAnalyticsFixtures();
  const invalidQueries = [
    "?startDate=2026-06-01",
    "?startDate=2026-02-30&endDate=2026-03-01",
    "?startDate=2026-06-03&endDate=2026-06-01",
    "?startDate=2010-01-01&endDate=2026-06-01",
  ];

  for (const query of invalidQueries) {
    const { status, body } = await requestAnalytics(query);
    assert.equal(status, 400);
    assert.equal(body.code, "VALIDATION_ERROR");
  }
  assert.equal(countQueries.length, 0);
  assert.equal(aggregateQueries.length, 0);
});
