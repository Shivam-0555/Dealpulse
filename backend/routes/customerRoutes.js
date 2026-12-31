const express = require("express");
const Customer = require("../models/Customer");
const { AppError } = require("../middleware/errorHandler");
const whatsappService = require("../services/whatsappService");
const { requireRole } = require("../middleware/rbac");

const router = express.Router();
const tenantFilter = (req, filter = {}) =>
  req.user?.companyId ? { ...filter, companyId: req.user.companyId } : filter;

router.get("/", async (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
  const filter = tenantFilter(req);
  if (req.query.search) {
    const search = String(req.query.search).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    filter.$or = [
      { name: { $regex: search, $options: "i" } },
      { phone: { $regex: search, $options: "i" } },
    ];
  }
  const [data, total] = await Promise.all([
    Customer.find(filter).populate("lead").sort({ updatedAt: -1 }).skip((page - 1) * limit).limit(limit),
    Customer.countDocuments(filter),
  ]);
  res.status(200).json({ success: true, data, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
});

router.post("/", requireRole("sales_executive", "sales_manager", "company_admin"), async (req, res) => {
  const { name = "", phone, lead } = req.body || {};
  if (!phone) throw new AppError("Phone is required", 400, "VALIDATION_ERROR");
  const normalizedPhone = whatsappService.normalizeWhatsAppNumber(phone);
  if (!whatsappService.isValidWhatsAppNumber(normalizedPhone)) {
    throw new AppError("Phone must be a valid E.164 phone number", 400, "VALIDATION_ERROR");
  }
  const customer = await Customer.create({
    name: String(name).trim(),
    phone: normalizedPhone,
    lead: lead || undefined,
    companyId: req.user?.companyId || undefined,
  });
  res.status(201).json({ success: true, data: customer });
});

router.get("/:id", async (req, res) => {
  const customer = req.user?.companyId
    ? await Customer.findOne(tenantFilter(req, { _id: req.params.id })).populate("lead")
    : await Customer.findById(req.params.id).populate("lead");
  if (!customer) throw new AppError("Customer not found", 404, "CUSTOMER_NOT_FOUND");
  res.status(200).json({ success: true, data: customer });
});

router.put("/:id", requireRole("sales_executive", "sales_manager", "company_admin"), async (req, res) => {
  const allowed = ["name", "phone", "lead", "providerCustomerId"];
  const unexpected = Object.keys(req.body || {}).filter((key) => !allowed.includes(key));
  if (unexpected.length) throw new AppError(`Unexpected fields: ${unexpected.join(", ")}`, 400, "VALIDATION_ERROR");
  const updates = { ...req.body };
  if (updates.phone !== undefined) {
    updates.phone = whatsappService.normalizeWhatsAppNumber(updates.phone);
    if (!whatsappService.isValidWhatsAppNumber(updates.phone)) {
      throw new AppError("Phone must be a valid E.164 phone number", 400, "VALIDATION_ERROR");
    }
  }
  const customer = req.user?.companyId
    ? await Customer.findOneAndUpdate(
        tenantFilter(req, { _id: req.params.id }),
        updates,
        { returnDocument: "after", runValidators: true }
      ).populate("lead")
    : await Customer.findByIdAndUpdate(req.params.id, updates, {
        returnDocument: "after",
        runValidators: true,
      }).populate("lead");
  if (!customer) throw new AppError("Customer not found", 404, "CUSTOMER_NOT_FOUND");
  res.status(200).json({ success: true, data: customer });
});

router.delete("/:id", requireRole("sales_manager", "company_admin"), async (req, res) => {
  const customer = req.user?.companyId
    ? await Customer.findOneAndDelete(tenantFilter(req, { _id: req.params.id }))
    : await Customer.findByIdAndDelete(req.params.id);
  if (!customer) throw new AppError("Customer not found", 404, "CUSTOMER_NOT_FOUND");
  res.status(200).json({ success: true, message: "Customer deleted successfully" });
});

module.exports = router;
