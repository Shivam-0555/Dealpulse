const test = require("node:test");
const assert = require("node:assert/strict");
const axios = require("axios");
const { AppError } = require("../middleware/errorHandler");
const Lead = require("../models/Lead");
const { scoreLead } = require("../services/aiService");

const lead = {
  name: "Riya Shah",
  email: "riya@example.invalid",
  phone: "+15550000005",
  company: "Northstar Labs",
  source: "Referral",
  status: "New",
  notes: "Requested a demo, has budget approval, and wants to launch this month.",
};

test("lead schema persists structured intelligence without affecting required lead fields", async () => {
  const document = new Lead({
    name: lead.name,
    phone: lead.phone,
    aiInsights: {
      strengths: ["Company is recorded."],
      weaknesses: ["Decision process is unknown."],
      buyingIntentIndicators: ["Notes mention a demo request."],
      riskFactors: ["Decision process is unknown."],
      qualificationReasoning: "Rule-based score 70/100.",
      recommendedActions: ["Confirm the buying process."],
      suggestedFollowUpMessage: "Hi Riya, can we schedule a call?",
      conversionStrategy: "Qualify the use case.",
      insightsProvider: "rule-based",
      requestedProvider: "heuristic",
      fallback: false,
      scoreBreakdown: [{ factor: "Company is available", points: 20 }],
    },
  });
  await document.validate();
  assert.equal(document.toObject().aiInsights.recommendedActions[0], "Confirm the buying process.");
});

const withEnvironment = async (updates, run) => {
  const previous = Object.fromEntries(
    Object.keys(updates).map((key) => [key, process.env[key]])
  );
  for (const [key, value] of Object.entries(updates)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    return await run();
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
};

test("heuristic analysis produces evidence-based lead insights and actions", async () => {
  const result = await scoreLead(lead, "heuristic");

  assert.equal(result.provider, "heuristic");
  assert.equal(result.insightsProvider, "rule-based");
  assert.equal(result.fallback, false);
  assert.equal(result.qualification, "Hot");
  assert.ok(result.strengths.some((item) => item.includes("Northstar Labs")));
  assert.ok(result.strengths.some((item) => item.includes("a demo or trial")));
  assert.ok(result.weaknesses.length > 0);
  assert.ok(result.buyingIntentIndicators.some((item) => item.includes("demo or trial")));
  assert.ok(result.riskFactors.some((item) => item.includes("decision process")));
  assert.match(result.qualificationReasoning, /Rule-based score/);
  assert.ok(result.recommendedActions.length > 0);
  assert.match(result.suggestedFollowUpMessage, /Riya/);
  assert.match(result.conversionStrategy, /Northstar Labs/);
  assert.deepEqual(result.reasons, result.riskFactors);
});

test("lost and converted leads receive status-appropriate guidance", async () => {
  const lost = await scoreLead({ ...lead, status: "Lost" }, "heuristic");
  assert.ok(lost.recommendedActions.some((item) => item.includes("keep the lead closed")));
  assert.match(lost.conversionStrategy, /Do not treat this as an active opportunity/);

  const converted = await scoreLead({ ...lead, status: "Converted" }, "heuristic");
  assert.ok(converted.recommendedActions.some((item) => item.includes("onboarding milestone")));
  assert.match(converted.conversionStrategy, /handoff/);
});

test("unconfigured OpenAI uses a clearly identified rule-based fallback", async () => {
  await withEnvironment({ OPENAI_API_KEY: undefined }, async () => {
    const result = await scoreLead(lead, "openai");
    assert.equal(result.provider, "heuristic");
    assert.equal(result.insightsProvider, "rule-based");
    assert.equal(result.requestedProvider, "openai");
    assert.equal(result.fallback, true);
    assert.match(result.fallbackReason, /OpenAI is not configured/);
    assert.ok(result.recommendedActions.length > 0);
  });
});

test("OpenAI response is validated and returned as model-generated analysis", async () => {
  const originalPost = axios.post;
  const generated = {
    score: 82,
    qualification: "Hot",
    summary: "Northstar Labs has a documented demo request and target launch window.",
    strengths: ["A demo request and launch window are documented."],
    weaknesses: ["Confirm the purchasing decision process."],
    buyingIntentIndicators: ["The notes record a demo and launch window."],
    riskFactors: ["Confirm the purchasing decision process."],
    qualificationReasoning: "The specific use case and timing support a high priority; confirm authority.",
    recommendedActions: ["Offer a demo focused on the launch use case."],
    suggestedFollowUpMessage: "Hi Riya, can we schedule a demo for Northstar Labs?",
    conversionStrategy: "Validate the use case and decision process during the demo.",
  };
  axios.post = async () => ({
    data: { choices: [{ message: { content: JSON.stringify(generated) } }] },
  });

  try {
    await withEnvironment({ OPENAI_API_KEY: "test-key" }, async () => {
      const result = await scoreLead(lead, "openai");
      assert.equal(result.provider, "openai");
      assert.equal(result.insightsProvider, "openai");
      assert.equal(result.fallback, false);
      assert.equal(result.score, generated.score);
      assert.deepEqual(result.recommendedActions, generated.recommendedActions);
      assert.deepEqual(result.buyingIntentIndicators, generated.buyingIntentIndicators);
    });
  } finally {
    axios.post = originalPost;
  }
});

test("authenticated lead-intelligence API returns and persists the OpenAI analysis contract", async () => {
  const originalPost = axios.post;
  const originalFindById = Lead.findById;
  const generated = {
    score: 82,
    qualification: "Hot",
    summary: "Northstar Labs has a documented demo request and target launch window.",
    strengths: ["A demo request and launch window are documented."],
    weaknesses: ["Confirm the purchasing decision process."],
    buyingIntentIndicators: ["The notes record a demo and launch window."],
    riskFactors: ["Confirm the purchasing decision process."],
    qualificationReasoning: "The documented use case and timing support follow-up.",
    recommendedActions: ["Offer a use-case-specific demo."],
    suggestedFollowUpMessage: "Hi Riya, can we schedule a demo for Northstar Labs?",
    conversionStrategy: "Validate the use case and decision process during the demo.",
  };
  const record = { ...lead, _id: "mock-lead-id", save: async () => undefined };
  let upstreamAuthorization;
  axios.post = async (url, body, config) => {
    upstreamAuthorization = config.headers.Authorization;
    return { data: { choices: [{ message: { content: JSON.stringify(generated) } }] } };
  };
  Lead.findById = async (id) => {
    assert.equal(id, "mock-lead-id");
    return record;
  };

  let server;
  try {
    await withEnvironment({
      NODE_ENV: "test",
      API_KEY: "unit-test-api-key",
      AI_PROVIDER: "openai",
      OPENAI_API_KEY: "unit-test-openai-key",
    }, async () => {
      const app = require("../app");
      server = app.listen(0);
      await new Promise((resolve) => server.once("listening", resolve));
      const response = await fetch(
        `http://127.0.0.1:${server.address().port}/api/leads/mock-lead-id/intelligence`,
        { headers: { "x-api-key": "unit-test-api-key" } }
      );
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(body.data.provider, "openai");
      assert.equal(body.data.insightsProvider, "openai");
      assert.deepEqual(body.data.weaknesses, generated.weaknesses);
      assert.deepEqual(body.data.buyingIntentIndicators, generated.buyingIntentIndicators);
      assert.deepEqual(body.data.recommendedActions, generated.recommendedActions);
      assert.equal(record.aiProvider, "openai");
      assert.equal(record.aiInsights.insightsProvider, "openai");
      assert.ok(record.lastScoredAt instanceof Date);
      assert.equal(upstreamAuthorization, "Bearer unit-test-openai-key");
      assert.equal(JSON.stringify(body).includes("unit-test-openai-key"), false);
    });
  } finally {
    if (server) {
      await new Promise((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
      });
    }
    axios.post = originalPost;
    Lead.findById = originalFindById;
  }
});

test("authenticated lead-intelligence API caches Ollama results and misses after lead data changes", async () => {
  const originalPost = axios.post;
  const originalFindById = Lead.findById;
  const generated = {
    score: 82,
    qualification: "Hot",
    summary: "Northstar Labs has a documented demo request and target launch window.",
    strengths: ["A demo request and launch window are documented."],
    weaknesses: ["Confirm the purchasing decision process."],
    buyingIntentIndicators: ["The notes record a demo and launch window."],
    riskFactors: ["Confirm the purchasing decision process."],
    qualificationReasoning: "The documented use case and timing support follow-up.",
    recommendedActions: ["Offer a use-case-specific demo."],
    suggestedFollowUpMessage: "Hi Riya, can we schedule a demo for Northstar Labs?",
    conversionStrategy: "Validate the use case and decision process during the demo.",
  };
  const record = {
    ...lead,
    notes: `${lead.notes} (Ollama cache test)`,
    _id: "mock-ollama-lead-id",
    save: async () => undefined,
  };
  let upstreamAuthorization;
  let upstreamCalls = 0;
  axios.post = async (url, body, config) => {
    upstreamCalls += 1;
    assert.equal(url, "http://127.0.0.1:11434/api/chat");
    assert.equal(body.model, "qwen2.5:3b");
    upstreamAuthorization = config.headers.Authorization;
    return {
      data: { model: "qwen2.5:3b", message: { content: JSON.stringify(generated) } },
    };
  };
  Lead.findById = async (id) => {
    assert.equal(id, "mock-ollama-lead-id");
    return record;
  };

  let server;
  try {
    await withEnvironment({
      NODE_ENV: "test",
      API_KEY: "unit-test-api-key",
      AI_PROVIDER: "ollama",
      OLLAMA_BASE_URL: "http://127.0.0.1:11434",
      OLLAMA_MODEL: "qwen2.5:3b",
      OLLAMA_KEEP_ALIVE: "10m",
    }, async () => {
      const app = require("../app");
      server = app.listen(0);
      await new Promise((resolve) => server.once("listening", resolve));
      const requestAnalysis = () =>
        fetch(
          `http://127.0.0.1:${server.address().port}/api/leads/mock-ollama-lead-id/intelligence`,
          { headers: { "x-api-key": "unit-test-api-key" } }
        );
      const response = await requestAnalysis();
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(body.data.provider, "ollama");
      assert.equal(body.data.insightsProvider, "ollama");
      assert.equal(body.data.model, "qwen2.5:3b");
      assert.deepEqual(body.data.recommendedActions, generated.recommendedActions);
      assert.equal(record.aiProvider, "ollama");
      assert.equal(record.aiInsights.insightsProvider, "ollama");
      assert.equal(record.aiInsights.requestedProvider, "ollama");
      assert.equal(upstreamAuthorization, undefined);
      assert.equal(upstreamCalls, 1);

      const cachedResponse = await requestAnalysis();
      assert.equal(cachedResponse.status, 200);
      assert.equal(upstreamCalls, 1);

      record.notes += " Updated purchase timeline.";
      const changedLeadResponse = await requestAnalysis();
      assert.equal(changedLeadResponse.status, 200);
      assert.equal(upstreamCalls, 2);
    });
  } finally {
    if (server) {
      await new Promise((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
      });
    }
    axios.post = originalPost;
    Lead.findById = originalFindById;
  }
});

test("OpenAI network failure falls back but malformed provider output remains an error", async () => {
  const originalPost = axios.post;
  try {
    await withEnvironment({ OPENAI_API_KEY: "test-key" }, async () => {
      axios.post = async () => {
        const error = new Error("network unavailable");
        error.code = "ECONNRESET";
        error.isAxiosError = true;
        throw error;
      };
      const fallback = await scoreLead(lead, "openai");
      assert.equal(fallback.fallback, true);
      assert.match(fallback.fallbackReason, /rule-based assessment/);

      axios.post = async () => ({
        data: { choices: [{ message: { content: JSON.stringify({ score: 70 }) } }] },
      });
      await assert.rejects(
        () => scoreLead(lead, "openai"),
        (error) => error instanceof AppError && error.code === "INVALID_PROVIDER_RESPONSE"
      );
    });
  } finally {
    axios.post = originalPost;
  }
});

test("unavailable Kipps provider falls back without claiming LLM-generated insights", async () => {
  await withEnvironment({ KIPPS_SCORE_URL: undefined, KIPPS_API_KEY: undefined }, async () => {
    const result = await scoreLead(lead, "kipps");
    assert.equal(result.provider, "heuristic");
    assert.equal(result.insightsProvider, "rule-based");
    assert.equal(result.requestedProvider, "kipps");
    assert.equal(result.fallback, true);
    assert.match(result.fallbackReason, /Kipps\.AI/);
  });
});

test("configured Kipps scoring is preserved while insights remain rule-based", async () => {
  const originalPost = axios.post;
  let requestConfig;
  axios.post = async (url, body, config) => {
    assert.equal(url, "https://kipps.example.invalid/score");
    assert.equal(body.lead.company, lead.company);
    requestConfig = config;
    return {
      data: {
        score: 76,
        qualification: "Hot",
        summary: "Provider scoring note",
        reasons: ["Provider scoring reason"],
      },
    };
  };

  try {
    await withEnvironment({
      KIPPS_SCORE_URL: "https://kipps.example.invalid/score",
      KIPPS_API_KEY: "test-key",
    }, async () => {
      const result = await scoreLead(lead, "kipps");
      assert.equal(requestConfig.headers.Authorization, "Api-Key test-key");
      assert.equal(result.score, 76);
      assert.equal(result.provider, "kipps");
      assert.equal(result.insightsProvider, "rule-based");
      assert.equal(result.fallback, false);
      assert.match(result.qualificationReasoning, /Provider scoring note/);
      assert.match(result.qualificationReasoning, /Provider scoring reason/);
    });
  } finally {
    axios.post = originalPost;
  }
});

test("Ollama generates validated lead insights using the configured local model", async () => {
  const originalPost = axios.post;
  const generated = {
    score: 82,
    qualification: "Hot",
    summary: "Northstar Labs has a documented demo request and target launch window.",
    strengths: ["A demo request and launch window are documented."],
    weaknesses: ["Confirm the purchasing decision process."],
    buyingIntentIndicators: ["The notes record a demo and launch window."],
    riskFactors: ["Confirm the purchasing decision process."],
    qualificationReasoning: "The documented use case and timing support follow-up.",
    recommendedActions: ["Offer a use-case-specific demo."],
    suggestedFollowUpMessage: "Hi Riya, can we schedule a demo for Northstar Labs?",
    conversionStrategy: "Validate the use case and decision process during the demo.",
  };
  let request;
  axios.post = async (url, body, config) => {
    request = { url, body, config };
    return { data: { model: "qwen2.5:3b", message: { content: JSON.stringify(generated) } } };
  };

  try {
    await withEnvironment({
      OLLAMA_BASE_URL: "http://127.0.0.1:11438/",
      OLLAMA_MODEL: "qwen2.5:3b",
      OLLAMA_KEEP_ALIVE: "10m",
      OLLAMA_TIMEOUT_MS: "120000",
    }, async () => {
      const result = await scoreLead({ ...lead, name: "Ollama Payload Test" }, "ollama");
      assert.equal(request.url, "http://127.0.0.1:11438/api/chat");
      assert.equal(request.body.model, "qwen2.5:3b");
      assert.equal(request.body.stream, false);
      assert.equal(request.body.format, "json");
      assert.equal(request.body.keep_alive, "10m");
      assert.equal(request.body.options.num_predict, 512);
      assert.equal(request.config.timeout, 120000);
      assert.equal(request.config.headers.Authorization, undefined);
      assert.equal(result.provider, "ollama");
      assert.equal(result.insightsProvider, "ollama");
      assert.equal(result.model, "qwen2.5:3b");
      assert.equal(result.fallback, false);
      assert.deepEqual(result.recommendedActions, generated.recommendedActions);
      assert.deepEqual(result.buyingIntentIndicators, generated.buyingIntentIndicators);
      assert.equal(result.suggestedFollowUpMessage, generated.suggestedFollowUpMessage);
    });
  } finally {
    axios.post = originalPost;
  }
});

test("concurrent identical Ollama analyses share one model request", async () => {
  const originalPost = axios.post;
  const generated = {
    score: 82,
    qualification: "Hot",
    summary: "Northstar Labs requested a demo and plans to evaluate soon.",
    strengths: ["A demo request is documented."],
    weaknesses: ["Confirm the purchasing process."],
    buyingIntentIndicators: ["The notes mention a demo request."],
    riskFactors: ["The purchasing process is unknown."],
    qualificationReasoning: "The demo request supports follow-up; confirm the decision process.",
    recommendedActions: ["Offer a focused demo."],
    suggestedFollowUpMessage: "Hi Riya, can we schedule a short demo?",
    conversionStrategy: "Use the demo to confirm fit and agree on a next step.",
  };
  let releaseRequest;
  const requestGate = new Promise((resolve) => {
    releaseRequest = resolve;
  });
  let upstreamCalls = 0;
  axios.post = async () => {
    upstreamCalls += 1;
    await requestGate;
    return {
      data: { model: "qwen2.5:3b", message: { content: JSON.stringify(generated) } },
    };
  };

  try {
    await withEnvironment({
      OLLAMA_BASE_URL: "http://127.0.0.1:11437",
      OLLAMA_MODEL: "concurrency-cache-test",
    }, async () => {
      const testLead = { ...lead, name: "Concurrent Cache Test", notes: "Unique in-flight cache test." };
      const first = scoreLead(testLead, "ollama");
      const second = scoreLead({ ...testLead }, "ollama");

      assert.equal(upstreamCalls, 1);
      releaseRequest();
      const [firstResult, secondResult] = await Promise.all([first, second]);
      assert.equal(firstResult.provider, "ollama");
      assert.deepEqual(secondResult.recommendedActions, firstResult.recommendedActions);
      assert.equal(upstreamCalls, 1);
    });
  } finally {
    releaseRequest();
    axios.post = originalPost;
  }
});

test("Ollama marks rule-based qualification-gap supplements transparently", async () => {
  const originalPost = axios.post;
  const generated = {
    score: 80,
    qualification: "Hot",
    summary: "Northstar Labs requested a demo and plans to evaluate soon.",
    strengths: ["A demo request and evaluation timeline are documented."],
    weaknesses: [],
    buyingIntentIndicators: ["The lead requested a demo."],
    riskFactors: [],
    qualificationReasoning: "The demo request and timeline indicate active interest.",
    recommendedActions: ["Confirm the decision process."],
    suggestedFollowUpMessage: "Hi Riya, can we schedule the Northstar Labs demo?",
    conversionStrategy: "Use the demo to validate fit and agree on a next step.",
  };
  axios.post = async () => ({
    data: { model: "qwen2.5:3b", message: { content: JSON.stringify(generated) } },
  });

  try {
    await withEnvironment({
      OLLAMA_BASE_URL: "http://127.0.0.1:11439",
      OLLAMA_MODEL: "qwen2.5:3b",
    }, async () => {
      const result = await scoreLead({ ...lead, name: "Ollama Gap Test" }, "ollama");
      assert.equal(result.provider, "ollama");
      assert.equal(result.insightsProvider, "ollama+rule-based");
      assert.equal(result.fallback, false);
      assert.ok(result.weaknesses.length > 0);
      assert.ok(result.riskFactors.length > 0);
      assert.deepEqual(result.reasons, result.riskFactors);
    });
  } finally {
    axios.post = originalPost;
  }
});

test("unavailable Ollama falls back to heuristic analysis, but invalid output remains an error", async () => {
  const originalPost = axios.post;
  try {
    await withEnvironment({ OLLAMA_BASE_URL: "http://localhost:11434" }, async () => {
      axios.post = async () => {
        const error = new Error("local model server unavailable");
        error.code = "ECONNREFUSED";
        error.isAxiosError = true;
        throw error;
      };
      const fallback = await scoreLead(lead, "ollama");
      assert.equal(fallback.provider, "heuristic");
      assert.equal(fallback.insightsProvider, "rule-based");
      assert.equal(fallback.requestedProvider, "ollama");
      assert.equal(fallback.fallback, true);
      assert.match(fallback.fallbackReason, /Ollama is not configured or temporarily unavailable/);

      axios.post = async () => ({
        data: { message: { content: JSON.stringify({ score: 70 }) } },
      });
      await assert.rejects(
        () => scoreLead(lead, "ollama"),
        (error) => error instanceof AppError && error.code === "INVALID_PROVIDER_RESPONSE"
      );
    });
  } finally {
    axios.post = originalPost;
  }
});

test("production Ollama loopback uses the visible rule-based fallback without a network request", async () => {
  const originalPost = axios.post;
  let requestMade = false;
  axios.post = async () => {
    requestMade = true;
    throw new Error("A production loopback request should not be made");
  };

  try {
    await withEnvironment({
      NODE_ENV: "production",
      OLLAMA_BASE_URL: "http://localhost:11434",
    }, async () => {
      const result = await scoreLead(lead, "ollama");
      assert.equal(requestMade, false);
      assert.equal(result.provider, "heuristic");
      assert.equal(result.requestedProvider, "ollama");
      assert.equal(result.fallback, true);
      assert.match(result.fallbackReason, /Ollama is not configured or temporarily unavailable/);
    });
  } finally {
    axios.post = originalPost;
  }
});

test("lead schema accepts Ollama as the requested and producing provider", async () => {
  const document = new Lead({
    name: lead.name,
    phone: lead.phone,
    aiProvider: "ollama",
    aiInsights: {
    insightsProvider: "ollama+rule-based",
      requestedProvider: "ollama",
    },
  });
  await document.validate();
  assert.equal(document.aiProvider, "ollama");
  assert.equal(document.aiInsights.insightsProvider, "ollama+rule-based");
  assert.equal(document.aiInsights.requestedProvider, "ollama");
});
