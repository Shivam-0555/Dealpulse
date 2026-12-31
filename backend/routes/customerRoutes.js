const express = require("express");
const Customer = require("../models/Customer");
const { AppError } = require("../middleware/errorHandler");
const whatsappService = require("../services/whatsappService");
const { requireRole } = require("../middleware/rbac");
const {
  getVisibleLeadIds,
  requireVisibleLead,
  visibleCustomerFilter,
} = require("../middleware/tenantAccess");
const { normalizeRole } = require("../middleware/rbac");

const router = express.Router();
router.get("/", async (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
  const filter = await visibleCustomerFilter(req);
  if (req.query.search) {
    const search = String(req.query.search).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    filter.$and = [{
      $or: [
      { name: { $regex: search, $options: "i" } },
      { phone: { $regex: search, $options: "i" } },
      ],
    }];
  }
  const visibleLeadIds = await getVisibleLeadIds(req);
  const [data, total] = await Promise.all([
    Customer.find(filter)
      .populate({ path: "lead", match: req.user?.companyId ? {
        companyId: req.user.companyId,
        ...(visibleLeadIds ? { _id: { $in: visibleLeadIds } } : {}),
      } : {} })
      .sort({ updatedAt: -1 }).skip((page - 1) * limit).limit(limit),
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
  const linkedLead = lead ? await requireVisibleLead(req, lead) : null;
  const role = normalizeRole(req.user?.role);
  const customer = await Customer.create({
    name: String(name).trim(),
    phone: normalizedPhone,
    lead: linkedLead?._id,
    assignedTo: linkedLead?.assignedTo || (
      req.user && role !== "company_admin" ? req.user.id : null
    ),
    companyId: req.user?.companyId || undefined,
  });
  res.status(201).json({ success: true, data: customer });
});

router.get("/:id", async (req, res) => {
  const filter = await visibleCustomerFilter(req);
  const customer = await Customer.findOne({ ...filter, _id: req.params.id })
    .populate({ path: "lead", match: req.user?.companyId ? { companyId: req.user.companyId } : {} });
  if (!customer) throw new AppError("Customer not found", 404, "CUSTOMER_NOT_FOUND");
  res.status(200).json({ success: true, data: customer });
});

router.put("/:id", requireRole("sales_executive", "sales_manager", "company_admin"), async (req, res) => {
  const allowed = ["name", "phone", "lead", "providerCustomerId"];
  const unexpected = Object.keys(req.body || {}).filter((key) => !allowed.includes(key));
  if (unexpected.length) throw new AppError(`Unexpected fields: ${unexpected.join(", ")}`, 400, "VALIDATION_ERROR");
  const updates = { ...req.body };
  const scope = await visibleCustomerFilter(req);
  const existing = await Customer.findOne({ ...scope, _id: req.params.id });
  if (!existing) throw new AppError("Customer not found", 404, "CUSTOMER_NOT_FOUND");
  if (updates.lead !== undefined && updates.lead) {
    const linkedLead = await requireVisibleLead(req, updates.lead);
    if (linkedLead.companyId && String(linkedLead.companyId) !== req.user.companyId) {
      throw new AppError("Lead is outside the active workspace", 404, "LEAD_NOT_FOUND");
    }
    updates.assignedTo = linkedLead.assignedTo || req.user.id;
  }
  if (updates.phone !== undefined) {
    updates.phone = whatsappService.normalizeWhatsAppNumber(updates.phone);
    if (!whatsappService.isValidWhatsAppNumber(updates.phone)) {
      throw new AppError("Phone must be a valid E.164 phone number", 400, "VALIDATION_ERROR");
    }
  }
  const customer = req.user?.companyId
    ? await Customer.findOneAndUpdate(
        { ...scope, _id: req.params.id },
        updates,
        { returnDocument: "after", runValidators: true }
      ).populate({ path: "lead", match: { companyId: req.user.companyId } })
    : await Customer.findByIdAndUpdate(req.params.id, updates, {
        returnDocument: "after",
        runValidators: true,
      }).populate("lead");
  if (!customer) throw new AppError("Customer not found", 404, "CUSTOMER_NOT_FOUND");
  res.status(200).json({ success: true, data: customer });
});

router.delete("/:id", requireRole("sales_manager", "company_admin"), async (req, res) => {
  const filter = await visibleCustomerFilter(req);
  const customer = req.user?.companyId
    ? await Customer.findOneAndDelete({ ...filter, _id: req.params.id })
    : await Customer.findByIdAndDelete(req.params.id);
  if (!customer) throw new AppError("Customer not found", 404, "CUSTOMER_NOT_FOUND");
  res.status(200).json({ success: true, message: "Customer deleted successfully" });
});

module.exports = router;
