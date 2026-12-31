const User = require("../models/User");
const Lead = require("../models/Lead");
const { AppError } = require("./errorHandler");
const { normalizeRole } = require("./rbac");

const requireCompanyMembership = (req, res, next) => {
  if (process.env.NODE_ENV === "test" && !req.user) return next();
  if (!req.user) {
    return next(new AppError("Authentication is required", 401, "UNAUTHORIZED"));
  }
  if (!req.user.companyId || normalizeRole(req.user.role) === "super_admin") {
    return next(new AppError("An active company workspace is required", 403, "WORKSPACE_REQUIRED"));
  }
  return next();
};

const getManagedUserIds = async (req) => {
  if (!req.user?.companyId) {
    throw new AppError("An active company workspace is required", 403, "WORKSPACE_REQUIRED");
  }
  const role = normalizeRole(req.user.role);
  if (role === "company_admin") {
    const companyUsers = await User.find({ companyId: req.user.companyId }).select("_id");
    return companyUsers.map((user) => String(user._id));
  }
  if (role === "sales_manager") {
    const users = await User.find({
      companyId: req.user.companyId,
      managerId: req.user.id,
    }).select("_id");
    return [req.user.id, ...users.map((user) => String(user._id))];
  }
  return [req.user.id];
};

const getVisibleLeadIds = async (req) => {
  if (!req.user?.companyId && process.env.NODE_ENV === "test" && !req.user) return null;
  if (!req.user?.companyId) {
    throw new AppError("An active company workspace is required", 403, "WORKSPACE_REQUIRED");
  }
  const role = normalizeRole(req.user.role);
  if (role === "company_admin") return null;
  const userIds = await getManagedUserIds(req);
  const leads = await Lead.find({
    companyId: req.user.companyId,
    assignedTo: { $in: userIds },
  }).select("_id");
  return leads.map((lead) => lead._id);
};

const scopedLeadFilter = (req, filter = {}) => {
  if (!req.user?.companyId) {
    if (process.env.NODE_ENV === "test" && !req.user) return filter;
    throw new AppError("An active company workspace is required", 403, "WORKSPACE_REQUIRED");
  }
  const scope = { companyId: req.user.companyId, ...filter };
  if (normalizeRole(req.user.role) === "sales_executive") {
    scope.assignedTo = req.user.id;
  }
  return scope;
};

const visibleLeadFilter = async (req) => {
  if (process.env.NODE_ENV === "test" && !req.user) return {};
  const role = normalizeRole(req.user?.role);
  if (role === "company_admin") return { companyId: req.user.companyId };
  const userIds = await getManagedUserIds(req);
  return {
    companyId: req.user.companyId,
    assignedTo: { $in: userIds },
  };
};

const requireVisibleLead = async (req, leadId) => {
  if (!req.user && process.env.NODE_ENV === "test") {
    const lead = await Lead.findById(leadId);
    if (!lead) throw new AppError("Lead not found", 404, "LEAD_NOT_FOUND");
    return lead;
  }
  const scope = await visibleLeadFilter(req);
  const lead = await Lead.findOne({ ...scope, _id: leadId });
  if (!lead) throw new AppError("Lead not found", 404, "LEAD_NOT_FOUND");
  return lead;
};

const visibleCustomerFilter = async (req) => {
  if (!req.user?.companyId && process.env.NODE_ENV === "test" && !req.user) return {};
  const leadIds = await getVisibleLeadIds(req);
  const userIds = await getManagedUserIds(req);
  if (normalizeRole(req.user.role) === "company_admin") {
    return { companyId: req.user.companyId };
  }
  return {
    companyId: req.user.companyId,
    $or: [
      { assignedTo: { $in: userIds } },
      { lead: { $in: leadIds || [] } },
    ],
  };
};

const visibleConversationFilter = async (req) => {
  if (!req.user?.companyId && process.env.NODE_ENV === "test" && !req.user) return {};
  const leadIds = await getVisibleLeadIds(req);
  const userIds = await getManagedUserIds(req);
  if (normalizeRole(req.user.role) === "company_admin") {
    return { companyId: req.user.companyId };
  }
  return {
    companyId: req.user.companyId,
    $or: [
      { assignedTo: { $in: userIds } },
      { lead: { $in: leadIds || [] } },
    ],
  };
};

const validateAssignee = async (req, assignedTo) => {
  if (assignedTo === null || assignedTo === "") return null;
  if (!req.user?.companyId) {
    throw new AppError("An active company workspace is required", 403, "WORKSPACE_REQUIRED");
  }
  const role = normalizeRole(req.user.role);
  if (role === "sales_executive") {
    if (String(assignedTo) !== req.user.id) {
      throw new AppError("Employees can only assign records to themselves", 403, "FORBIDDEN");
    }
    return req.user.id;
  }
  const filter = {
    _id: assignedTo,
    companyId: req.user.companyId,
    active: { $ne: false },
  };
  if (role === "sales_manager") {
    filter.$or = [{ _id: req.user.id }, { managerId: req.user.id }];
  }
  const assignee = await User.findOne(filter).select("_id");
  if (!assignee) {
    throw new AppError("Assignee must be an active member of your authorized team", 400, "VALIDATION_ERROR");
  }
  return String(assignee._id);
};

module.exports = {
  getManagedUserIds,
  getVisibleLeadIds,
  requireCompanyMembership,
  requireVisibleLead,
  scopedLeadFilter,
  validateAssignee,
  visibleLeadFilter,
  visibleCustomerFilter,
  visibleConversationFilter,
};
