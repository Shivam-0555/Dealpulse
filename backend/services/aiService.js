const axios = require("axios");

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
  if (!Number.isFinite(score)) {
    throw new Error("Kipps.AI response did not contain a numeric score");
  }

  const qualification = String(
    data?.qualification ?? data?.lead_qualification ?? data?.data?.qualification ?? ""
  ).trim();

  if (!qualification) {
    throw new Error("Kipps.AI response did not contain a qualification");
  }

  return {
    score: clamp(score, 0, 100),
    qualification:
      ["Cold", "Warm", "Hot"].includes(qualification)
        ? qualification
        : qualification.toLowerCase() === "hot"
          ? "Hot"
          : qualification.toLowerCase() === "warm"
            ? "Warm"
            : "Cold",
    provider: "kipps",
    reasons: Array.isArray(data.reasons)
      ? data.reasons.map(String)
      : [],
    summary:
      data.summary ||
      data.reason ||
      data.data?.summary ||
      "Kipps.AI lead qualification completed.",
  };
};

const scoreWithKipps = async (lead) => {
  const endpoint = process.env.KIPPS_SCORE_URL;
  if (!endpoint) {
    throw new Error("KIPPS_SCORE_URL is required when AI_PROVIDER=kipps");
  }
  if (!process.env.KIPPS_API_KEY) {
    throw new Error("KIPPS_API_KEY is required for Kipps.AI scoring");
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
  return calculateHeuristicScore(lead);
};

module.exports = {
  calculateHeuristicScore,
  parseKippsResult,
  scoreLead,
};