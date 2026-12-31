const express = require("express");
const crypto = require("node:crypto");
const bcrypt = require("bcryptjs");
const User = require("../models/User");
const Invitation = require("../models/Invitation");
const Company = require("../models/Company");
const { AppError } = require("../middleware/errorHandler");
const { requireAuth } = require("../middleware/auth");
const { requireRole } = require("../middleware/rbac");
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

router.get("/", requireAuth, requireRole("company_admin"), async (req, res) => {
  const [members, invitations] = await Promise.all([
    User.find({ companyId: req.user.companyId })
      .select("_id name email role active managerId createdAt")
      .sort({ createdAt: -1 }),
    Invitation.find({
      companyId: req.user.companyId,
      status: "pending",
      expiresAt: { $gt: new Date() },
    })
      .select("_id email role managerId expiresAt invitedBy createdAt")
      .sort({ createdAt: -1 }),
  ]);
  res.status(200).json({ success: true, data: { members, invitations } });
});

router.get("/company", requireAuth, requireRole("company_admin"), async (req, res) => {
  const company = await Company.findById(req.user.companyId).select("_id name slug createdAt");
  if (!company) throw new AppError("Company not found", 404, "COMPANY_NOT_FOUND");
  res.status(200).json({ success: true, data: company });
});

router.put("/company", requireAuth, requireRole("company_admin"), async (req, res) => {
  const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
  if (!name || name.length > 160) {
    throw new AppError("Company name must contain 1 to 160 characters", 400, "VALIDATION_ERROR");
  }
  const unexpected = Object.keys(req.body || {}).filter((key) => key !== "name");
  if (unexpected.length) throw new AppError(`Unexpected fields: ${unexpected.join(", ")}`, 400, "VALIDATION_ERROR");
  const company = await Company.findByIdAndUpdate(
    req.user.companyId,
    { $set: { name } },
    { returnDocument: "after", runValidators: true }
  ).select("_id name slug createdAt");
  if (!company) throw new AppError("Company not found", 404, "COMPANY_NOT_FOUND");
  res.status(200).json({ success: true, data: company });
});

router.post("/invitations", requireAuth, requireRole("company_admin"), async (req, res) => {
  const email = typeof req.body?.email === "string"
    ? req.body.email.trim().toLowerCase()
    : "";
  const requestedRole = req.body?.role || "sales_executive";
  if (!validEmail(email)) throw new AppError("A valid email is required", 400, "VALIDATION_ERROR");
  if (!validRole(requestedRole)) throw new AppError("Role is invalid", 400, "VALIDATION_ERROR");
  if (!req.user.companyId) throw new AppError("Company workspace is required", 403, "FORBIDDEN");
  let managerId = null;
  if (req.body.managerId) {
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
  const delivery = await sendInvitationEmail(invitation, "your Dealpulse workspace");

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

router.post("/invitations/:id/resend", requireAuth, requireRole("company_admin"), async (req, res) => {
  const invitation = await Invitation.findOne({
    _id: req.params.id,
    companyId: req.user.companyId,
  }).select("+tokenHash");
  if (!invitation) throw new AppError("Invitation not found", 404, "INVITATION_NOT_FOUND");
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
  const delivery = await sendInvitationEmail(invitation, "your Dealpulse workspace");
  res.status(200).json({
    success: true,
    message: delivery.delivered
      ? "Invitation resent"
      : "Invitation refreshed, but email delivery is not configured",
    data: { emailDelivered: delivery.delivered },
  });
});

router.delete("/invitations/:id", requireAuth, requireRole("company_admin"), async (req, res) => {
  const invitation = await Invitation.findOneAndUpdate(
    { _id: req.params.id, companyId: req.user.companyId, status: "pending" },
    { $set: { status: "revoked" } },
    { returnDocument: "after" }
  );
  if (!invitation) throw new AppError("Pending invitation not found", 404, "INVITATION_NOT_FOUND");
  res.status(200).json({ success: true, message: "Invitation revoked" });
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
  const allowed = ["role", "active", "managerId"];
  const unexpected = Object.keys(req.body || {}).filter((key) => !allowed.includes(key));
  if (unexpected.length) throw new AppError(`Unexpected fields: ${unexpected.join(", ")}`, 400, "VALIDATION_ERROR");
  if (req.body.role !== undefined && !validRole(req.body.role)) {
    throw new AppError("Role is invalid", 400, "VALIDATION_ERROR");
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
  if (req.body.role && roleAliases[req.body.role] === "manager") {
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
