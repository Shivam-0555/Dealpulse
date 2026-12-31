const FollowUp = require("../models/FollowUp");
const { AppError } = require("../middleware/errorHandler");
const {
  getVisibleLeadIds,
  requireVisibleLead,
} = require("../middleware/tenantAccess");
const { normalizeRole } = require("../middleware/rbac");

const allowedFields = ["leadId", "title", "notes", "dueAt", "status"];
const validId = /^[a-f\d]{24}$/i;
const zonedDateTime =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/;

const validateInput = (body, partial = false) => {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new AppError("Follow-up data is required", 400, "VALIDATION_ERROR");
  }

  const unexpected = Object.keys(body).filter((key) => !allowedFields.includes(key));
  if (unexpected.length) {
    throw new AppError(
      `Unexpected fields: ${unexpected.join(", ")}`,
      400,
      "VALIDATION_ERROR"
    );
  }
  if (!partial && (!body.leadId || !body.title || !body.dueAt)) {
    throw new AppError(
      "Lead, title, and due date are required",
      400,
      "VALIDATION_ERROR"
    );
  }
  if (partial && Object.keys(body).length === 0) {
    throw new AppError("At least one field is required", 400, "VALIDATION_ERROR");
  }

  const values = {};
  if (body.leadId !== undefined) {
    if (typeof body.leadId !== "string" || !validId.test(body.leadId)) {
      throw new AppError("Lead id is invalid", 400, "VALIDATION_ERROR");
    }
    values.leadId = body.leadId;
  }
  if (body.title !== undefined) {
    if (typeof body.title !== "string" || !body.title.trim() || body.title.trim().length > 160) {
      throw new AppError("Title must contain 1 to 160 characters", 400, "VALIDATION_ERROR");
    }
    values.title = body.title.trim();
  }
  if (body.notes !== undefined) {
    if (typeof body.notes !== "string" || body.notes.length > 2000) {
      throw new AppError("Notes cannot exceed 2000 characters", 400, "VALIDATION_ERROR");
    }
    values.notes = body.notes.trim();
  }
  if (body.dueAt !== undefined) {
    if (typeof body.dueAt !== "string" || !zonedDateTime.test(body.dueAt)) {
      throw new AppError(
        "Due date must be an ISO date-time with a timezone",
        400,
        "VALIDATION_ERROR"
      );
    }
    const dueAt = new Date(body.dueAt);
    if (Number.isNaN(dueAt.getTime())) {
      throw new AppError("Due date is invalid", 400, "VALIDATION_ERROR");
    }
    values.dueAt = dueAt;
  }
  if (body.status !== undefined) {
    if (!["Pending", "Completed"].includes(body.status)) {
      throw new AppError(
        "Status must be Pending or Completed; Overdue is calculated from the due date",
        400,
        "VALIDATION_ERROR"
      );
    }
    values.status = body.status;
  }
  return values;
};

const requireLead = requireVisibleLead;

const serializeFollowUp = (followUp, now = new Date()) => {
  const data = typeof followUp.toObject === "function"
    ? followUp.toObject()
    : { ...followUp };
  const status = data.status === "Completed"
    ? "Completed"
    : new Date(data.dueAt).getTime() < now.getTime()
      ? "Overdue"
      : "Pending";
  return { ...data, status };
};

const requireFollowUpId = (id) => {
  if (!validId.test(id || "")) {
    throw new AppError("Follow-up id is invalid", 400, "VALIDATION_ERROR");
  }
};

exports.getFollowUps = async (req, res) => {
  const view = req.query.view || "upcoming";
  if (!["upcoming", "overdue", "history"].includes(view)) {
    throw new AppError(
      "View must be upcoming, overdue, or history",
      400,
      "VALIDATION_ERROR"
    );
  }

  const now = new Date();
  const filters = {
    upcoming: { status: "Pending", dueAt: { $gte: now } },
    overdue: { status: "Pending", dueAt: { $lt: now } },
    history: { status: "Completed" },
  };
  const filter = req.user?.companyId
    ? { companyId: req.user.companyId, ...filters[view] }
    : { ...filters[view] };
  let visibleLeadIds = null;
  if (req.user?.companyId && normalizeRole(req.user.role) !== "company_admin") {
    visibleLeadIds = (await getVisibleLeadIds(req)) || [];
    filter.lead = { $in: visibleLeadIds };
  }
  if (req.query.leadId !== undefined) {
    if (typeof req.query.leadId !== "string" || !validId.test(req.query.leadId)) {
      throw new AppError("Lead id is invalid", 400, "VALIDATION_ERROR");
    }
    if (visibleLeadIds && !visibleLeadIds.some((id) => String(id) === req.query.leadId)) {
      filter.lead = { $in: [] };
    } else {
      filter.lead = req.query.leadId;
    }
  }

  const sort = view === "history" ? { completedAt: -1 } : { dueAt: 1 };
  const followUps = await FollowUp.find(filter)
    .populate({ path: "lead", select: "name email company", match: req.user?.companyId ? { companyId: req.user.companyId } : {} })
    .sort(sort);

  res.status(200).json({
    success: true,
    data: followUps.map((followUp) => serializeFollowUp(followUp, now)),
  });
};

exports.createFollowUp = async (req, res) => {
  const values = validateInput(req.body);
  await requireLead(req, values.leadId);
  const status = values.status || "Pending";
  const followUp = await FollowUp.create({
    companyId: req.user?.companyId || undefined,
    lead: values.leadId,
    title: values.title,
    notes: values.notes || "",
    dueAt: values.dueAt,
    status,
    completedAt: status === "Completed" ? new Date() : null,
  });

  res.status(201).json({
    success: true,
    message: "Follow-up created successfully",
    data: serializeFollowUp(followUp),
  });
};

exports.updateFollowUp = async (req, res) => {
  requireFollowUpId(req.params.id);
  const values = validateInput(req.body, true);
  const followUpFilter = req.user?.companyId
    ? { companyId: req.user.companyId, _id: req.params.id }
    : { _id: req.params.id };
  if (req.user?.companyId && normalizeRole(req.user.role) !== "company_admin") {
    followUpFilter.lead = { $in: (await getVisibleLeadIds(req)) || [] };
  }
  const followUp = req.user?.companyId
    ? await FollowUp.findOne(followUpFilter)
    : await FollowUp.findById(req.params.id);
  if (!followUp) {
    throw new AppError("Follow-up not found", 404, "FOLLOW_UP_NOT_FOUND");
  }
  if (values.leadId) await requireLead(req, values.leadId);

  if (values.status === "Completed" && followUp.status !== "Completed") {
    followUp.completedAt = new Date();
  } else if (values.status === "Pending" && followUp.status === "Completed") {
    followUp.completedAt = null;
  }
  if (values.leadId) followUp.lead = values.leadId;
  if (values.title !== undefined) followUp.title = values.title;
  if (values.notes !== undefined) followUp.notes = values.notes;
  if (values.dueAt) followUp.dueAt = values.dueAt;
  if (values.status) followUp.status = values.status;
  await followUp.save();

  res.status(200).json({
    success: true,
    message: "Follow-up updated successfully",
    data: serializeFollowUp(followUp),
  });
};

exports.deleteFollowUp = async (req, res) => {
  requireFollowUpId(req.params.id);
  const filter = req.user?.companyId
    ? { companyId: req.user.companyId, _id: req.params.id }
    : { _id: req.params.id };
  if (req.user?.companyId && normalizeRole(req.user.role) !== "company_admin") {
    filter.lead = { $in: (await getVisibleLeadIds(req)) || [] };
  }
  const followUp = req.user?.companyId
    ? await FollowUp.findOneAndDelete(filter)
    : await FollowUp.findByIdAndDelete(req.params.id);
  if (!followUp) {
    throw new AppError("Follow-up not found", 404, "FOLLOW_UP_NOT_FOUND");
  }

  res.status(200).json({
    success: true,
    message: "Follow-up deleted successfully",
  });
};
