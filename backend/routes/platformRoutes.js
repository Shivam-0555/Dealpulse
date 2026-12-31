const express = require("express");
const mongoose = require("mongoose");
const Company = require("../models/Company");
const User = require("../models/User");
const Lead = require("../models/Lead");
const Customer = require("../models/Customer");
const Conversation = require("../models/Conversation");
const FollowUp = require("../models/FollowUp");
const CompanyRegistration = require("../models/CompanyRegistration");
const emailService = require("../services/emailService");
const { requireRole } = require("../middleware/rbac");
const { AppError } = require("../middleware/errorHandler");

const router = express.Router();
router.use(requireRole("super_admin"));

router.get("/overview", async (req, res) => {
  const [companies, users, leads, customers, conversations, followUps, pendingRegistrations] =
    await Promise.all([
      Company.find().select("_id name slug status createdAt").sort({ createdAt: -1 }).limit(500),
      User.aggregate([{ $group: { _id: "$companyId", count: { $sum: 1 } } }]),
      Lead.aggregate([{ $group: { _id: "$companyId", count: { $sum: 1 } } }]),
      Customer.aggregate([{ $group: { _id: "$companyId", count: { $sum: 1 } } }]),
      Conversation.aggregate([{ $group: { _id: "$companyId", count: { $sum: 1 } } }]),
      FollowUp.aggregate([{ $group: { _id: "$companyId", count: { $sum: 1 } } }]),
      CompanyRegistration.countDocuments({ status: "pending" }),
    ]);

  const countByCompany = (rows) =>
    new Map(rows.map((row) => [String(row._id), row.count]));
  const userCounts = countByCompany(users);
  const leadCounts = countByCompany(leads);
  const customerCounts = countByCompany(customers);
  const conversationCounts = countByCompany(conversations);
  const followUpCounts = countByCompany(followUps);

  res.status(200).json({
    success: true,
    data: {
      totals: {
        companies: companies.length,
        activeCompanies: companies.filter((company) => company.status !== "suspended").length,
        suspendedCompanies: companies.filter((company) => company.status === "suspended").length,
        pendingRegistrations,
        users: users.reduce((sum, row) => sum + row.count, 0),
        leads: leads.reduce((sum, row) => sum + row.count, 0),
      },
      companies: companies.map((company) => ({
        ...company.toObject(),
        counts: {
          users: userCounts.get(String(company._id)) || 0,
          leads: leadCounts.get(String(company._id)) || 0,
          customers: customerCounts.get(String(company._id)) || 0,
          conversations: conversationCounts.get(String(company._id)) || 0,
          followUps: followUpCounts.get(String(company._id)) || 0,
        },
      })),
    },
  });
});

const escapedRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const registrationFields =
  "_id ownerName ownerEmail companyName businessEmail industry website phone country status companyId ownerUserId reviewedBy reviewedAt reviewNote createdAt updatedAt";

router.get("/company-registrations", async (req, res) => {
  const status = typeof req.query.status === "string" ? req.query.status : "all";
  const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
  if (!["all", "pending", "approved", "rejected"].includes(status) || search.length > 100) {
    throw new AppError("Registration filter is invalid", 400, "VALIDATION_ERROR");
  }
  const filter = {};
  if (status === "pending") filter.status = { $in: ["pending", "processing"] };
  else if (status !== "all") filter.status = status;
  if (search) {
    const matcher = new RegExp(escapedRegex(search), "i");
    filter.$or = [
      { companyName: matcher },
      { ownerName: matcher },
      { ownerEmail: matcher },
      { businessEmail: matcher },
    ];
  }
  const requests = await CompanyRegistration.find(filter)
    .select(registrationFields)
    .sort({ createdAt: -1 })
    .limit(200);
  res.status(200).json({ success: true, data: requests });
});

router.get("/company-registrations/:id", async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new AppError("Registration id is invalid", 400, "VALIDATION_ERROR");
  const registration = await CompanyRegistration.findById(req.params.id)
    .select(registrationFields);
  if (!registration) throw new AppError("Registration request not found", 404, "REGISTRATION_NOT_FOUND");
  res.status(200).json({ success: true, data: registration });
});

router.post("/company-registrations/:id/approve", async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new AppError("Registration id is invalid", 400, "VALIDATION_ERROR");
  if (Object.keys(req.body || {}).length) {
    throw new AppError("Approval does not accept client-supplied company or owner fields", 400, "VALIDATION_ERROR");
  }
  const claimed = await CompanyRegistration.findOneAndUpdate(
    { _id: req.params.id, status: "pending" },
    { $set: { status: "processing", reviewedBy: req.user.id, reviewedAt: new Date() } },
    { returnDocument: "after" }
  ).select("+passwordHash");
  if (!claimed) {
    const current = await CompanyRegistration.findById(req.params.id).select(registrationFields);
    if (!current) throw new AppError("Registration request not found", 404, "REGISTRATION_NOT_FOUND");
    if (current.status === "approved") {
      return res.status(200).json({
        success: true,
        message: "Company registration is already approved",
        data: { companyId: current.companyId, ownerUserId: current.ownerUserId },
      });
    }
    throw new AppError("Only pending registrations can be approved", 409, "REGISTRATION_NOT_PENDING");
  }

  let createdCompanyId = null;
  let createdUserId = null;
  try {
    let company = await Company.findOne({ businessEmail: claimed.businessEmail });
    let owner = await User.findOne({ email: claimed.ownerEmail });
    if (company && owner &&
        String(owner.companyId) === String(company._id) &&
        ["admin", "company_admin"].includes(owner.role)) {
      await Company.updateOne({ _id: company._id }, { $set: { ownerUserId: owner._id } });
    } else {
      if (company || owner) {
        throw new AppError("An owner account or company already exists for this registration", 409, "DUPLICATE_RESOURCE");
      }
      const baseSlug = claimed.companyName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "")
        .slice(0, 80);
      if (!baseSlug) throw new AppError("Company name cannot form a valid workspace slug", 400, "VALIDATION_ERROR");
      let slug = baseSlug;
      let suffix = 1;
      while (await Company.exists({ slug })) slug = `${baseSlug}-${suffix++}`;
      company = await Company.create({
        name: claimed.companyName,
        slug,
        businessEmail: claimed.businessEmail,
        industry: claimed.industry,
        website: claimed.website,
        phone: claimed.phone,
        country: claimed.country,
        status: "active",
      });
      createdCompanyId = company._id;
      owner = await User.create({
        name: claimed.ownerName,
        email: claimed.ownerEmail,
        passwordHash: claimed.passwordHash,
        role: "company_admin",
        companyId: company._id,
        active: true,
      });
      createdUserId = owner._id;
      await Company.updateOne({ _id: company._id }, { $set: { ownerUserId: owner._id } });
    }

    const finalized = await CompanyRegistration.findOneAndUpdate(
      { _id: claimed._id, status: "processing" },
      {
        $set: { status: "approved", companyId: company._id, ownerUserId: owner._id },
        $unset: { passwordHash: 1 },
      }
    );
    if (!finalized) throw new AppError("Registration changed during approval", 409, "REGISTRATION_CHANGED");
    let ownerEmailDelivered = false;
    const appUrl = (process.env.APP_URL || "").replace(/\/+$/, "");
    if (appUrl && process.env.NODE_ENV !== "test") {
      try {
        const delivery = await emailService.sendEmail({
          to: owner.email,
          subject: "Your HeadPlus company workspace was approved",
          text: `Your company workspace was approved. Sign in to HeadPlus: ${appUrl}/`,
          html: `<p>Your company workspace was approved.</p><p><a href="${appUrl}/">Sign in to HeadPlus</a></p>`,
        });
        ownerEmailDelivered = delivery.delivered === true;
      } catch (error) {
        console.error("Company approval notice failed", {
          name: error.name,
          code: error.code,
        });
      }
    }
    return res.status(200).json({
      success: true,
      message: ownerEmailDelivered
        ? "Company approved; the owner was notified by email"
        : "Company approved; no owner notification email was delivered",
      data: { companyId: company._id, ownerUserId: owner._id, emailDelivered: ownerEmailDelivered },
    });
  } catch (error) {
    if (createdUserId) await User.deleteOne({ _id: createdUserId });
    if (createdCompanyId) await Company.deleteOne({ _id: createdCompanyId });
    await CompanyRegistration.updateOne(
      { _id: claimed._id, status: "processing" },
      { $set: { status: "pending" }, $unset: { reviewedBy: 1, reviewedAt: 1 } }
    );
    throw error;
  }
});

router.post("/company-registrations/:id/reject", async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new AppError("Registration id is invalid", 400, "VALIDATION_ERROR");
  const note = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
  const unexpected = Object.keys(req.body || {}).filter((key) => key !== "reason");
  if (unexpected.length || note.length > 1000) {
    throw new AppError("Rejection reason must be 1000 characters or fewer", 400, "VALIDATION_ERROR");
  }
  const registration = await CompanyRegistration.findOneAndUpdate(
    { _id: req.params.id, status: "pending" },
    {
      $set: {
        status: "rejected",
        reviewedBy: req.user.id,
        reviewedAt: new Date(),
        reviewNote: note,
      },
      $unset: { passwordHash: 1 },
    },
    { returnDocument: "after" }
  ).select(registrationFields);
  if (!registration) throw new AppError("Pending registration request not found", 404, "REGISTRATION_NOT_FOUND");
  res.status(200).json({ success: true, message: "Company registration rejected", data: registration });
});

router.get("/companies", async (req, res) => {
  const status = typeof req.query.status === "string" ? req.query.status : "all";
  const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
  if (!["all", "active", "suspended"].includes(status) || search.length > 100) {
    throw new AppError("Company filter is invalid", 400, "VALIDATION_ERROR");
  }
  const filter = {};
  if (status === "active") filter.status = { $ne: "suspended" };
  if (status === "suspended") filter.status = "suspended";
  if (search) {
    const matcher = new RegExp(escapedRegex(search), "i");
    filter.$or = [{ name: matcher }, { slug: matcher }, { businessEmail: matcher }];
  }
  const companies = await Company.find(filter)
    .select("_id name slug businessEmail industry status createdAt ownerUserId")
    .sort({ createdAt: -1 })
    .limit(200);
  res.status(200).json({ success: true, data: companies });
});

router.patch("/companies/:id/status", async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new AppError("Company id is invalid", 400, "VALIDATION_ERROR");
  const unexpected = Object.keys(req.body || {}).filter((key) => key !== "status");
  const status = req.body?.status;
  if (unexpected.length || !["active", "suspended"].includes(status)) {
    throw new AppError("Company status must be active or suspended", 400, "VALIDATION_ERROR");
  }
  const company = await Company.findByIdAndUpdate(
    req.params.id,
    { $set: { status } },
    { returnDocument: "after", runValidators: true }
  ).select("_id name slug status");
  if (!company) throw new AppError("Company not found", 404, "COMPANY_NOT_FOUND");
  res.status(200).json({ success: true, data: company });
});

module.exports = router;
