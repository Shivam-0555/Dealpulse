const express = require("express");
const crypto = require("node:crypto");
const bcrypt = require("bcryptjs");
const User = require("../models/User");
const Invitation = require("../models/Invitation");
const Company = require("../models/Company");
const MembershipRequest = require("../models/MembershipRequest");
const { AppError } = require("../middleware/errorHandler");
const { requireAuth } = require("../middleware/auth");
const { normalizeRole, requireRole } = require("../middleware/rbac");
const { getDescendantUserIds } = require("../middleware/tenantAccess");
const emailService = require("../services/emailService");

const router = express.Router();

const validEmail = (value) =>
  typeof value === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
const validNewPassword = (value) =>
  typeof value === "string" &&
  value.length >= 8 &&
  Buffer.byteLength(value, "utf8") <= 72;
const roleAliases = {
  company_admin: "admin",
  sales_manager: "manager",
  sales_executive: "agent",
  admin: "admin",
  manager: "manager",
  agent: "agent",
};
const validRole = (role) => Object.prototype.hasOwnProperty.call(roleAliases, role);
const hashToken = (token) =>
  crypto.createHash("sha256").update(String(token)).digest("hex");

const sendInvitationEmail = async (invitation, companyName) => {
  const appUrl = (process.env.APP_URL || "").replace(/\/+$/, "");
  const token = invitation.plainToken;
  const acceptUrl = appUrl
    ? `${appUrl}/?inviteToken=${encodeURIComponent(token)}`
    : "";
  return emailService.sendEmail({
    to: invitation.email,
    subject: `Join ${companyName}`,
    text: acceptUrl
      ? `Accept your team invitation: ${acceptUrl}`
      : "Team invitation created, but APP_URL is not configured.",
    html: acceptUrl
      ? `<p>Accept your team invitation:</p><p><a href="${acceptUrl}">${acceptUrl}</a></p>`
      : "<p>APP_URL is not configured.</p>",
  });
};

router.get("/", requireAuth, requireRole("company_admin", "sales_manager"), async (req, res) => {
  const isAdmin = normalizeRole(req.user.role) === "company_admin";
  const visibleIds = isAdmin
    ? null
    : [req.user.id, ...(await getDescendantUserIds(req.user.companyId, req.user.id))];
  const memberFilter = { companyId: req.user.companyId };
  const invitationFilter = {
    companyId: req.user.companyId,
    status: "pending",
    expiresAt: { $gt: new Date() },
  };
  if (visibleIds) {
    memberFilter._id = { $in: visibleIds };
    invitationFilter.invitedBy = req.user.id;
  }
  const [members, invitations] = await Promise.all([
    User.find(memberFilter)
      .select("_id name email role active managerId createdAt")
      .sort({ createdAt: -1 }),
    Invitation.find(invitationFilter)
      .select("_id email role managerId expiresAt invitedBy createdAt")
      .sort({ createdAt: -1 }),
  ]);
  res.status(200).json({ success: true, data: { members, invitations } });
});

router.get("/company", requireAuth, requireRole("company_admin"), async (req, res) => {
  const company = await Company.findById(req.user.companyId)
    .select("_id name slug businessEmail industry website phone country status createdAt");
  if (!company) throw new AppError("Company not found", 404, "COMPANY_NOT_FOUND");
  res.status(200).json({ success: true, data: company });
});

router.put("/company", requireAuth, requireRole("company_admin"), async (req, res) => {
  const allowedFields = ["name", "businessEmail", "industry", "website", "phone", "country"];
  const unexpected = Object.keys(req.body || {}).filter((key) => !allowedFields.includes(key));
  if (unexpected.length) throw new AppError(`Unexpected fields: ${unexpected.join(", ")}`, 400, "VALIDATION_ERROR");
  const updates = {};
  for (const field of allowedFields) {
    if (req.body?.[field] === undefined) continue;
    if (typeof req.body[field] !== "string") {
      throw new AppError(`${field} must be a string`, 400, "VALIDATION_ERROR");
    }
    updates[field] = req.body[field].trim();
  }
  if (!Object.keys(updates).length) throw new AppError("At least one company field is required", 400, "VALIDATION_ERROR");
  if (!updates.name && req.body.name !== undefined) throw new AppError("Company name is required", 400, "VALIDATION_ERROR");
  if (updates.name?.length > 160 || updates.industry?.length > 100 ||
      updates.website?.length > 300 || updates.phone?.length > 40 ||
      updates.country?.length > 100 ||
      (updates.businessEmail && !validEmail(updates.businessEmail))) {
    throw new AppError("Company profile fields are invalid", 400, "VALIDATION_ERROR");
  }
  if (updates.website && !/^https?:\/\/\S+$/i.test(updates.website)) {
    throw new AppError("Website must be an HTTP or HTTPS URL", 400, "VALIDATION_ERROR");
  }
  const company = await Company.findByIdAndUpdate(
    req.user.companyId,
    { $set: updates },
    { returnDocument: "after", runValidators: true }
  ).select("_id name slug businessEmail industry website phone country status createdAt");
  if (!company) throw new AppError("Company not found", 404, "COMPANY_NOT_FOUND");
  res.status(200).json({ success: true, data: company });
});

router.post("/invitations", requireAuth, requireRole("company_admin", "sales_manager"), async (req, res) => {
  const isAdmin = normalizeRole(req.user.role) === "company_admin";
  const unexpected = Object.keys(req.body || {}).filter((key) => !["email", "role", "managerId"].includes(key));
  if (unexpected.length) throw new AppError(`Unexpected fields: ${unexpected.join(", ")}`, 400, "VALIDATION_ERROR");
  const email = typeof req.body?.email === "string"
    ? req.body.email.trim().toLowerCase()
    : "";
  const requestedRole = req.body?.role || "sales_executive";
  if (!validEmail(email)) throw new AppError("A valid email is required", 400, "VALIDATION_ERROR");
  if (!validRole(requestedRole)) throw new AppError("Role is invalid", 400, "VALIDATION_ERROR");
  if (!isAdmin && roleAliases[requestedRole] !== "agent") {
    throw new AppError("Managers may invite Sales Executives only", 403, "FORBIDDEN");
  }
  if (roleAliases[requestedRole] === "admin" && req.body.managerId) {
    throw new AppError("Company Admin invitations cannot be assigned to a manager", 400, "VALIDATION_ERROR");
  }
  if (!req.user.companyId) throw new AppError("Company workspace is required", 403, "FORBIDDEN");
  let managerId = isAdmin ? null : req.user.id;
  if (req.body.managerId) {
    if (!isAdmin) throw new AppError("Managers cannot assign invitations to another manager", 403, "FORBIDDEN");
    const manager = await User.findOne({
      _id: req.body.managerId,
      companyId: req.user.companyId,
      role: { $in: ["manager", "sales_manager"] },
      active: { $ne: false },
    }).select("_id");
    if (!manager) throw new AppError("Manager must be an active manager in this company", 400, "VALIDATION_ERROR");
    managerId = manager._id;
  }

  const existing = await User.findOne({ email });
  if (existing && String(existing.companyId) === req.user.companyId) {
    throw new AppError("A user with this email is already in the workspace", 409, "DUPLICATE_RESOURCE");
  }
  await Invitation.updateMany(
    { companyId: req.user.companyId, email, status: "pending" },
    { $set: { status: "revoked" } }
  );

  const token = crypto.randomBytes(32).toString("hex");
  const ttl = Math.max(5, Number(process.env.INVITATION_TTL_MINUTES) || 72 * 60);
  const invitation = await Invitation.create({
    companyId: req.user.companyId,
    email,
    role: roleAliases[requestedRole],
    tokenHash: hashToken(token),
    invitedBy: req.user.id,
    managerId,
    expiresAt: new Date(Date.now() + ttl * 60 * 1000),
  });
  invitation.plainToken = token;
  const company = await Company.findById(req.user.companyId).select("name");
  const delivery = await sendInvitationEmail(invitation, company?.name || "your HeadPlus workspace");

  res.status(201).json({
    success: true,
    message: delivery.delivered
      ? "Invitation sent"
      : "Invitation created, but email delivery is not configured",
    data: {
      id: invitation._id,
      email: invitation.email,
      role: invitation.role,
      status: invitation.status,
      expiresAt: invitation.expiresAt,
      emailDelivered: delivery.delivered,
    },
  });
});

router.post("/invitations/:id/resend", requireAuth, requireRole("company_admin", "sales_manager"), async (req, res) => {
  const isAdmin = normalizeRole(req.user.role) === "company_admin";
  const invitation = await Invitation.findOne({
    _id: req.params.id,
    companyId: req.user.companyId,
  }).select("+tokenHash");
  if (!invitation) throw new AppError("Invitation not found", 404, "INVITATION_NOT_FOUND");
  if (!isAdmin && String(invitation.invitedBy) !== req.user.id) {
    throw new AppError("Managers may only resend invitations they created", 403, "FORBIDDEN");
  }
  if (invitation.status !== "pending") {
    throw new AppError("Only pending invitations can be resent", 409, "INVITATION_NOT_PENDING");
  }

  const token = crypto.randomBytes(32).toString("hex");
  invitation.tokenHash = hashToken(token);
  invitation.expiresAt = new Date(
    Date.now() + Math.max(5, Number(process.env.INVITATION_TTL_MINUTES) || 72 * 60) * 60 * 1000
  );
  await invitation.save();
  invitation.plainToken = token;
  const company = await Company.findById(req.user.companyId).select("name");
  const delivery = await sendInvitationEmail(invitation, company?.name || "your HeadPlus workspace");
  res.status(200).json({
    success: true,
    message: delivery.delivered
      ? "Invitation resent"
      : "Invitation refreshed, but email delivery is not configured",
    data: { emailDelivered: delivery.delivered },
  });
});

router.delete("/invitations/:id", requireAuth, requireRole("company_admin", "sales_manager"), async (req, res) => {
  const isAdmin = normalizeRole(req.user.role) === "company_admin";
  const existing = await Invitation.findOne({
    _id: req.params.id,
    companyId: req.user.companyId,
    status: "pending",
  }).select("invitedBy");
  if (!existing) throw new AppError("Pending invitation not found", 404, "INVITATION_NOT_FOUND");
  if (!isAdmin && String(existing.invitedBy) !== req.user.id) {
    throw new AppError("Managers may only revoke invitations they created", 403, "FORBIDDEN");
  }
  const invitation = await Invitation.findOneAndUpdate(
    { _id: req.params.id, companyId: req.user.companyId, status: "pending" },
    { $set: { status: "revoked" } },
    { returnDocument: "after" }
  );
  if (!invitation) throw new AppError("Pending invitation not found", 404, "INVITATION_NOT_FOUND");
  res.status(200).json({ success: true, message: "Invitation revoked" });
});

router.get("/membership-requests", requireAuth, requireRole("company_admin"), async (req, res) => {
  const status = typeof req.query.status === "string" ? req.query.status : "pending";
  if (!["pending", "approved", "rejected", "all"].includes(status)) {
    throw new AppError("Membership request status is invalid", 400, "VALIDATION_ERROR");
  }
  const filter = { companyId: req.user.companyId };
  if (status !== "all") filter.status = status;
  const requests = await MembershipRequest.find(filter)
    .populate("userId", "_id name email createdAt")
    .select("_id userId status assignedRole reviewedBy reviewedAt reviewNote createdAt")
    .sort({ createdAt: -1 })
    .limit(200);
  res.status(200).json({ success: true, data: requests });
});

router.post("/membership-requests/:id/approve", requireAuth, requireRole("company_admin"), async (req, res) => {
  const unexpected = Object.keys(req.body || {}).filter((key) => key !== "role");
  const requestedRole = req.body?.role || "sales_executive";
  if (unexpected.length || !["sales_executive", "sales_manager"].includes(requestedRole)) {
    throw new AppError("Memberships may be assigned only Sales Executive or Sales Manager roles", 400, "VALIDATION_ERROR");
  }
  const claimed = await MembershipRequest.findOneAndUpdate(
    { _id: req.params.id, companyId: req.user.companyId, status: "pending" },
    { $set: { status: "processing" } },
    { returnDocument: "after" }
  );
  if (!claimed) throw new AppError("Pending membership request not found", 404, "MEMBERSHIP_REQUEST_NOT_FOUND");

  let member;
  let approvalCommitted = false;
  try {
    member = await User.findOneAndUpdate(
      {
        _id: claimed.userId,
        companyId: null,
        role: "normal_user",
        active: { $ne: false },
      },
      {
        $set: {
          companyId: req.user.companyId,
          role: roleAliases[requestedRole],
          managerId: null,
        },
      },
      { returnDocument: "after", runValidators: true }
    );
    if (!member) {
      throw new AppError("Applicant already joined a workspace or is no longer eligible", 409, "MEMBERSHIP_NOT_ELIGIBLE");
    }
    const approved = await MembershipRequest.findOneAndUpdate(
      { _id: claimed._id, companyId: req.user.companyId, status: "processing" },
      {
        $set: {
          status: "approved",
          assignedRole: roleAliases[requestedRole],
          reviewedBy: req.user.id,
          reviewedAt: new Date(),
        },
      },
      { returnDocument: "after" }
    );
    if (!approved) throw new AppError("Membership request changed during approval", 409, "MEMBERSHIP_REQUEST_CHANGED");
    approvalCommitted = true;
    await MembershipRequest.updateMany(
      {
        userId: claimed.userId,
        _id: { $ne: claimed._id },
        status: "pending",
      },
      {
        $set: {
          status: "rejected",
          reviewNote: "Applicant joined another company workspace",
          reviewedBy: req.user.id,
          reviewedAt: new Date(),
        },
      }
    );
    return res.status(200).json({
      success: true,
      message: "Membership approved",
      data: { request: approved, member: { id: member._id, name: member.name, email: member.email, role: member.role } },
    });
  } catch (error) {
    if (member && !approvalCommitted) {
      await User.updateOne(
        { _id: member._id, companyId: req.user.companyId, role: roleAliases[requestedRole] },
        { $set: { companyId: null, role: "normal_user", managerId: null } }
      );
    }
    if (!approvalCommitted) {
      await MembershipRequest.updateOne(
        { _id: claimed._id, status: "processing" },
        { $set: { status: "pending" } }
      );
    }
    throw error;
  }
});

router.post("/membership-requests/:id/reject", requireAuth, requireRole("company_admin"), async (req, res) => {
  const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
  const unexpected = Object.keys(req.body || {}).filter((key) => key !== "reason");
  if (unexpected.length || reason.length > 1000) {
    throw new AppError("Rejection reason must be 1000 characters or fewer", 400, "VALIDATION_ERROR");
  }
  const request = await MembershipRequest.findOneAndUpdate(
    { _id: req.params.id, companyId: req.user.companyId, status: "pending" },
    {
      $set: {
        status: "rejected",
        reviewedBy: req.user.id,
        reviewedAt: new Date(),
        reviewNote: reason,
      },
    },
    { returnDocument: "after" }
  );
  if (!request) throw new AppError("Pending membership request not found", 404, "MEMBERSHIP_REQUEST_NOT_FOUND");
  res.status(200).json({ success: true, message: "Membership request rejected", data: request });
});

router.post("/invitations/accept", async (req, res) => {
  const token = typeof req.body?.token === "string" ? req.body.token.trim() : "";
  const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
  const password = req.body?.password;
  if (!token) throw new AppError("Invitation token is required", 400, "VALIDATION_ERROR");
  if (!name || !validNewPassword(password)) {
    throw new AppError("Name and a password of 8 or more characters and at most 72 UTF-8 bytes are required", 400, "VALIDATION_ERROR");
  }

  const invitation = await Invitation.findOne({
    tokenHash: hashToken(token),
    status: "pending",
    expiresAt: { $gt: new Date() },
  }).select("+tokenHash");
  if (!invitation) {
    throw new AppError("Invitation is invalid, expired, or already used", 400, "INVALID_INVITATION");
  }
  const company = await Company.findOne({
    _id: invitation.companyId,
    status: { $ne: "suspended" },
  }).select("_id");
  if (!company) throw new AppError("The invitation workspace is unavailable", 403, "WORKSPACE_SUSPENDED");
  if (await User.findOne({ email: invitation.email })) {
    throw new AppError("A user with this email already exists", 409, "DUPLICATE_RESOURCE");
  }
  const user = await User.create({
    name,
    email: invitation.email,
    passwordHash: await bcrypt.hash(password, 12),
    role: invitation.role,
    companyId: invitation.companyId,
    managerId: invitation.managerId,
    active: true,
  });
  invitation.status = "accepted";
  invitation.acceptedAt = new Date();
  await invitation.save();

  res.status(201).json({
    success: true,
    message: "Invitation accepted",
    data: {
      id: user._id,
      name: user.name,
      email: user.email,
      role: user.role,
      companyId: user.companyId,
    },
  });
});

router.put("/members/:id", requireAuth, requireRole("company_admin"), async (req, res) => {
  if (req.params.id === req.user.id) {
    throw new AppError("You cannot change your own role or activation status", 400, "VALIDATION_ERROR");
  }
  const currentMember = await User.findOne({
    _id: req.params.id,
    companyId: req.user.companyId,
  }).select("_id role");
  if (!currentMember) throw new AppError("Team member not found", 404, "MEMBER_NOT_FOUND");
  const allowed = ["role", "active", "managerId"];
  const unexpected = Object.keys(req.body || {}).filter((key) => !allowed.includes(key));
  if (unexpected.length) throw new AppError(`Unexpected fields: ${unexpected.join(", ")}`, 400, "VALIDATION_ERROR");
  if (req.body.role !== undefined && !validRole(req.body.role)) {
    throw new AppError("Role is invalid", 400, "VALIDATION_ERROR");
  }
  const resultingRole = req.body.role === undefined
    ? roleAliases[currentMember.role]
    : roleAliases[req.body.role];
  if (resultingRole === "admin" && req.body.managerId) {
    throw new AppError("Company Admins cannot be assigned to a manager", 400, "VALIDATION_ERROR");
  }
  if (req.body.active !== undefined && typeof req.body.active !== "boolean") {
    throw new AppError("Active must be true or false", 400, "VALIDATION_ERROR");
  }
  if (req.body.managerId !== undefined && req.body.managerId !== null) {
    const descendants = await getDescendantUserIds(req.user.companyId, req.params.id);
    if (
      String(req.body.managerId) === String(req.params.id) ||
      descendants.includes(String(req.body.managerId))
    ) {
      throw new AppError("A team member cannot report to themselves or their own descendant", 400, "VALIDATION_ERROR");
    }
    const manager = await User.findOne({
      _id: req.body.managerId,
      companyId: req.user.companyId,
      role: { $in: ["manager", "sales_manager"] },
      active: { $ne: false },
    }).select("_id");
    if (!manager) throw new AppError("Manager must be an active manager in this company", 400, "VALIDATION_ERROR");
  }
  if (Object.keys(req.body || {}).length === 0) {
    throw new AppError("At least one field is required", 400, "VALIDATION_ERROR");
  }

  const updates = {};
  if (req.body.role !== undefined) updates.role = roleAliases[req.body.role];
  if (req.body.active !== undefined) updates.active = req.body.active;
  if (req.body.managerId !== undefined) updates.managerId = req.body.managerId;
  if (req.body.role && ["admin", "manager"].includes(roleAliases[req.body.role])) {
    updates.managerId = null;
  }

  const member = await User.findOneAndUpdate(
    { _id: req.params.id, companyId: req.user.companyId },
    req.body.active === false
      ? { $set: updates, $inc: { sessionVersion: 1 } }
      : { $set: updates },
    { returnDocument: "after", runValidators: true }
  ).select("_id name email role active managerId createdAt");
  if (!member) throw new AppError("Team member not found", 404, "MEMBER_NOT_FOUND");
  res.status(200).json({ success: true, data: member });
});

module.exports = router;
