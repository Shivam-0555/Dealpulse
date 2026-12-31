
const Lead = require("../models/Lead");
const { scoreLead } = require("../services/aiService");
const { AppError } = require("../middleware/errorHandler");
const {
  requireVisibleLead,
  validateAssignee,
  visibleLeadFilter,
} = require("../middleware/tenantAccess");
const { normalizeRole } = require("../middleware/rbac");

const escapeRegex = (value) =>
  String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const validateLeadInput = (body, partial = false) => {
  const allowed = ["name", "email", "phone", "company", "source", "status", "notes", "assignedTo"];
  const unexpected = Object.keys(body).filter((key) => !allowed.includes(key));
  if (unexpected.length) {
    throw new AppError(
      `Unexpected fields: ${unexpected.join(", ")}`,
      400,
      "VALIDATION_ERROR"
    );
  }

  if (!partial && (!body.name || !body.phone)) {
    throw new AppError(
      "Name and phone are required",
      400,
      "VALIDATION_ERROR"
    );
  }

  if (body.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email)) {
    throw new AppError("Email is invalid", 400, "VALIDATION_ERROR");
  }
};

const requireLead = requireVisibleLead;

const persistLeadAnalysis = (lead, result) => {
  lead.score = result.score;
  lead.qualification = result.qualification;
  lead.aiSummary = result.summary;
  lead.aiReasons = result.reasons || result.riskFactors || [];
  lead.aiProvider = result.provider;
  lead.aiInsights = {
    strengths: result.strengths || [],
    weaknesses: result.weaknesses || [],
    buyingIntentIndicators: result.buyingIntentIndicators || [],
    riskFactors: result.riskFactors || [],
    qualificationReasoning: result.qualificationReasoning || "",
    recommendedActions: result.recommendedActions || [],
    suggestedFollowUpMessage: result.suggestedFollowUpMessage || "",
    conversionStrategy: result.conversionStrategy || "",
    insightsProvider: result.insightsProvider || "rule-based",
    requestedProvider: result.requestedProvider || result.provider,
    fallback: Boolean(result.fallback),
    fallbackReason: result.fallbackReason || "",
    scoreBreakdown: result.scoreBreakdown || [],
  };
  lead.lastScoredAt = new Date();
};

// 1. CREATE LEAD
exports.createLead = async (req, res) => {
  validateLeadInput(req.body);
  const role = normalizeRole(req.user?.role);
  const assignedTo = role === "sales_executive"
    ? req.user.id
    : req.body.assignedTo === undefined
      ? role === "sales_manager" ? req.user.id : null
      : await validateAssignee(req, req.body.assignedTo);
  const lead = await Lead.create({
    ...req.body,
    companyId: req.user?.companyId || undefined,
    assignedTo,
  });

  res.status(201).json({
    success: true,
    message: "Lead created successfully",
    data: lead,
  });
};

// 2. GET ALL LEADS
exports.getAllLeads = async (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
  const skip = (page - 1) * limit;
  const filter = await visibleLeadFilter(req);

  if (req.query.status) {
    filter.status = req.query.status;
  }
  if (req.query.source) {
    filter.source = req.query.source;
  }
  if (req.query.qualification) {
    filter.qualification = req.query.qualification;
  }
  if (req.query.search) {
    const search = escapeRegex(req.query.search);
    filter.$or = [
      { name: { $regex: search, $options: "i" } },
      { email: { $regex: search, $options: "i" } },
      { phone: { $regex: search, $options: "i" } },
      { company: { $regex: search, $options: "i" } },
    ];
  }
  if (req.query.minScore !== undefined || req.query.maxScore !== undefined) {
    filter.score = {};
    if (req.query.minScore !== undefined) {
      filter.score.$gte = Math.max(0, Number(req.query.minScore) || 0);
    }
    if (req.query.maxScore !== undefined) {
      filter.score.$lte = Math.min(100, Number(req.query.maxScore) || 100);
    }
  }

  const sortField = ["name", "createdAt", "updatedAt", "score", "status"].includes(
    req.query.sortBy
  )
    ? req.query.sortBy
    : "createdAt";
  const sortDirection = req.query.sortOrder === "asc" ? 1 : -1;

  const [leads, total] = await Promise.all([
    Lead.find(filter)
      .sort({ [sortField]: sortDirection })
      .skip(skip)
      .limit(limit),
    Lead.countDocuments(filter),
  ]);

  res.status(200).json({
    success: true,
    data: leads,
    pagination: {
      page,
      limit,
      total,
      pages: Math.ceil(total / limit),
    },
  });
};

// 3. GET SINGLE LEAD
exports.getLeadById = async (req, res) => {
  const lead = await requireLead(req, req.params.id);
  res.status(200).json({
    success: true,
    data: lead,
  });
};

// 4. UPDATE LEAD
exports.updateLead = async (req, res) => {
  validateLeadInput(req.body, true);
  const currentLead = await requireLead(req, req.params.id);
  const role = normalizeRole(req.user?.role);
  if (req.body.assignedTo !== undefined && role === "sales_executive") {
    throw new AppError("Employees cannot reassign leads", 403, "FORBIDDEN");
  }
  const updates = { ...req.body };
  if (req.body.assignedTo !== undefined) {
    updates.assignedTo = await validateAssignee(req, req.body.assignedTo);
  }
  const lead = req.user?.companyId
    ? await Lead.findOneAndUpdate(
        { ...(await visibleLeadFilter(req)), _id: currentLead._id },
        updates,
        { returnDocument: "after", runValidators: true }
      )
    : await Lead.findByIdAndUpdate(req.params.id, updates, {
        returnDocument: "after", runValidators: true,
      });

  if (!lead) {
    throw new AppError("Lead not found", 404, "LEAD_NOT_FOUND");
  }

  res.status(200).json({
    success: true,
    message: "Lead updated successfully",
    data: lead,
  });
};

// 5. DELETE LEAD
exports.deleteLead = async (req, res) => {
  const currentLead = await requireLead(req, req.params.id);
  const lead = req.user?.companyId
    ? await Lead.findOneAndDelete({
        ...(await visibleLeadFilter(req)),
        _id: currentLead._id,
      })
    : await Lead.findByIdAndDelete(req.params.id);
  if (!lead) {
    throw new AppError("Lead not found", 404, "LEAD_NOT_FOUND");
  }

  res.status(200).json({
    success: true,
    message: "Lead deleted successfully",
  });
};

exports.scoreLead = async (req, res) => {
  const lead = await requireLead(req, req.params.id);
  const requestedProvider = req.body?.provider || process.env.AI_PROVIDER || "heuristic";
  if (!["heuristic", "kipps", "openai", "ollama"].includes(requestedProvider)) {
    throw new AppError(
      "Provider must be heuristic, kipps, openai, or ollama",
      400,
      "VALIDATION_ERROR"
    );
  }

  const result = await scoreLead(lead, requestedProvider);
  persistLeadAnalysis(lead, result);
  await lead.save();

  res.status(200).json({
    success: true,
    message: "Lead scoring completed",
    data: {
      lead,
      scoring: result,
    },
  });
};

exports.qualifyLead = async (req, res) => {
  req.body = {
    ...(req.body || {}),
    provider: req.body?.provider || process.env.AI_PROVIDER || "heuristic",
  };
  return exports.scoreLead(req, res);
};

exports.getLeadIntelligence = async (req, res) => {
  const lead = await requireLead(req, req.params.id);
  const result = await scoreLead(lead);
  persistLeadAnalysis(lead, result);
  await lead.save();
  res.status(200).json({ success: true, data: result });
};
