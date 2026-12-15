const axios = require("axios");
const { AppError } = require("../middleware/errorHandler");

const clamp = (value, minimum, maximum) =>
  Math.min(maximum, Math.max(minimum, value));

const calculateHeuristicScore = (lead) => {
  let score = 0;
  const reasons = [];

  if (lead.name) {
    score += 10;
  } else {
    reasons.push("Name is missing");
  }

  if (lead.email) {
    score += 15;
  } else {
    reasons.push("Email is missing");
  }

  if (lead.phone) {
    score += 15;
  } else {
    reasons.push("Phone is missing");
  }

  if (lead.company) {
    score += 20;
  } else {
    reasons.push("Company is missing");
  }

  if (lead.notes && lead.notes.length >= 20) {
    score += 10;
  } else {
    reasons.push("Lead notes lack sales context");
  }

  const sourceScores = {
    Referral: 20,
    "Inbound Call": 15,
    "Website": 10,
    "WhatsApp": 10,
    "Social Media": 5,
  };
  score += sourceScores[lead.source] || 5;

  const statusScores = {
    Qualified: 10,
    Converted: 15,
    Contacted: 5,
    New: 0,
    Lost: -20,
  };
  score += statusScores[lead.status] || 0;

  const qualification =
    score >= 70 ? "Hot" : score >= 40 ? "Warm" : "Cold";

  return {
    score: clamp(score, 0, 100),
    qualification,
    provider: "heuristic",
    reasons,
    summary: `Explainable heuristic qualification: ${qualification} lead with a score of ${clamp(score, 0, 100)}.`,
  };
};

const parseKippsResult = (data) => {
  const score = Number(data?.score ?? data?.lead_score ?? data?.data?.score);
  if (!Number.isFinite(score) || score < 0 || score > 100) {
    throw new AppError("Kipps.AI returned an invalid score", 502, "INVALID_PROVIDER_RESPONSE");
  }

  const qualification = String(
    data?.qualification ?? data?.lead_qualification ?? data?.data?.qualification ?? ""
  ).trim();

  const normalizedQualification = qualification.toLowerCase();
  if (!["cold", "warm", "hot"].includes(normalizedQualification)) {
    throw new AppError("Kipps.AI returned an invalid qualification", 502, "INVALID_PROVIDER_RESPONSE");
  }

  return {
    score,
    qualification: normalizedQualification[0].toUpperCase() + normalizedQualification.slice(1),
    provider: "kipps",
    reasons: Array.isArray(data?.reasons)
      ? data.reasons.map(String)
      : [],
    summary: String(data?.summary || data?.reason || data?.data?.summary || ""),
  };
};

const scoreWithKipps = async (lead) => {
  const endpoint = process.env.KIPPS_SCORE_URL;
  if (!endpoint) {
    throw new AppError("KIPPS_SCORE_URL is required when AI_PROVIDER=kipps", 503, "INTEGRATION_NOT_CONFIGURED");
  }
  if (!process.env.KIPPS_API_KEY) {
    throw new AppError("KIPPS_API_KEY is required for Kipps.AI scoring", 503, "INTEGRATION_NOT_CONFIGURED");
  }

  const response = await axios.post(
    endpoint,
    {
      lead: {
        name: lead.name,
        email: lead.email,
        phone: lead.phone,
        company: lead.company,
        source: lead.source,
        status: lead.status,
        notes: lead.notes,
      },
    },
    {
      headers: {
        Authorization: `Api-Key ${process.env.KIPPS_API_KEY}`,
        "Content-Type": "application/json",
      },
      timeout: Number(process.env.KIPPS_TIMEOUT_MS) || 10000,
    }
  );

  return parseKippsResult(response.data);
};

const scoreLead = async (lead, provider = process.env.AI_PROVIDER || "heuristic") => {
  if (provider === "kipps") {
    return scoreWithKipps(lead);
  }
  if (provider === "openai") {
    return analyzeLeadWithOpenAI(lead);
  }
  if (provider === "heuristic") {
    return calculateHeuristicScore(lead);
  }
  throw new AppError("Unsupported AI provider", 503, "INTEGRATION_NOT_CONFIGURED");
};

const analyzeLeadWithOpenAI = async (lead) => {
  if (!process.env.OPENAI_API_KEY) {
    throw new AppError("OPENAI_API_KEY is required for AI lead analysis", 503, "INTEGRATION_NOT_CONFIGURED");
  }
  const response = await axios.post(
    process.env.OPENAI_API_URL || "https://api.openai.com/v1/chat/completions",
    {
      model: process.env.OPENAI_MODEL || "gpt-4o-mini",
      temperature: 0.2,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content: "You are a CRM sales analyst. Analyze only the supplied lead data. Return valid JSON with score (0-100), qualification (Cold/Warm/Hot), summary, reasons (array), and recommendedActions (array).",
        },
        {
          role: "user",
          content: JSON.stringify({
            name: lead.name,
            email: lead.email,
            phone: lead.phone,
            company: lead.company,
            source: lead.source,
            status: lead.status,
            notes: lead.notes,
          }),
        },
      ],
    },
    {
      headers: {
        Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        "Content-Type": "application/json",
      },
      timeout: Number(process.env.AI_TIMEOUT_MS) || 15000,
    }
  );

  const content = response.data?.choices?.[0]?.message?.content;
  if (!content) throw new AppError("AI provider returned no analysis content", 502, "INVALID_PROVIDER_RESPONSE");
  let parsed;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new AppError("AI provider returned invalid JSON", 502, "INVALID_PROVIDER_RESPONSE");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new AppError("AI provider returned invalid analysis data", 502, "INVALID_PROVIDER_RESPONSE");
  }
  const score = Number(parsed.score);
  if (!Number.isFinite(score) || score < 0 || score > 100) {
    throw new AppError("AI provider returned an invalid score", 502, "INVALID_PROVIDER_RESPONSE");
  }
  const qualification = ["Cold", "Warm", "Hot"].find(
    (value) => value.toLowerCase() === String(parsed.qualification).trim().toLowerCase()
  );
  const hasStringArray = (value) =>
    Array.isArray(value) && value.every((item) => typeof item === "string");
  if (
    !qualification ||
    typeof parsed.summary !== "string" ||
    !parsed.summary.trim() ||
    !hasStringArray(parsed.reasons) ||
    !hasStringArray(parsed.recommendedActions)
  ) {
    throw new AppError("AI provider returned incomplete analysis", 502, "INVALID_PROVIDER_RESPONSE");
  }
  return {
    score,
    qualification,
    summary: parsed.summary.trim(),
    reasons: parsed.reasons,
    recommendedActions: parsed.recommendedActions,
    provider: "openai",
  };
};

module.exports = {
  calculateHeuristicScore,
  parseKippsResult,
  scoreLead,
  analyzeLeadWithOpenAI,
};