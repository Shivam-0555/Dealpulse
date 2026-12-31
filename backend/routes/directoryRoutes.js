const express = require("express");
const mongoose = require("mongoose");
const Company = require("../models/Company");
const MembershipRequest = require("../models/MembershipRequest");
const User = require("../models/User");
const { AppError } = require("../middleware/errorHandler");
const { requireAuth } = require("../middleware/auth");

const router = express.Router();

const requireNormalUser = async (req, res, next) => {
  if (req.user?.role !== "normal_user" || req.user.companyId) {
    return next(new AppError("Company discovery is available to users without a workspace", 403, "FORBIDDEN"));
  }
  return next();
};

const escapedRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

router.get("/companies", requireAuth, requireNormalUser, async (req, res) => {
  const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
  if (search.length > 100) {
    throw new AppError("Search must be 100 characters or fewer", 400, "VALIDATION_ERROR");
  }
  const filter = { status: { $ne: "suspended" } };
  if (search) {
    const matcher = new RegExp(escapedRegex(search), "i");
    filter.$or = [
      { name: matcher },
      { industry: matcher },
      { country: matcher },
    ];
  }
  const companies = await Company.find(filter)
    .select("_id name slug industry website country createdAt")
    .sort({ name: 1 })
    .limit(100);
  res.status(200).json({ success: true, data: companies });
});

router.get("/requests", requireAuth, async (req, res) => {
  const requests = await MembershipRequest.find({ userId: req.user.id })
    .populate("companyId", "_id name slug status")
    .select("_id companyId status assignedRole reviewNote reviewedAt createdAt updatedAt")
    .sort({ createdAt: -1 })
    .limit(100);
  res.status(200).json({ success: true, data: requests });
});

router.post("/companies/:companyId/join", requireAuth, requireNormalUser, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.companyId)) {
    throw new AppError("Company id is invalid", 400, "VALIDATION_ERROR");
  }
  const unexpected = Object.keys(req.body || {});
  if (unexpected.length) {
    throw new AppError("Join requests do not accept role or ownership fields", 400, "VALIDATION_ERROR");
  }
  const [company, user, pending] = await Promise.all([
    Company.findOne({
      _id: req.params.companyId,
      status: { $ne: "suspended" },
    }).select("_id name"),
    User.findOne({ _id: req.user.id, companyId: null, role: "normal_user", active: { $ne: false } }).select("_id"),
    MembershipRequest.findOne({
      userId: req.user.id,
      companyId: req.params.companyId,
      status: { $in: ["pending", "processing"] },
    }).select("_id"),
  ]);
  if (!company) throw new AppError("Company was not found or is unavailable", 404, "COMPANY_NOT_FOUND");
  if (!user) throw new AppError("An account may request access only before joining a workspace", 403, "FORBIDDEN");
  if (pending) throw new AppError("A request for this company is already pending", 409, "DUPLICATE_RESOURCE");

  const request = await MembershipRequest.create({
    companyId: company._id,
    userId: req.user.id,
  });
  res.status(201).json({
    success: true,
    message: "Membership request submitted",
    data: { id: request._id, companyId: company._id, status: request.status },
  });
});

module.exports = router;
