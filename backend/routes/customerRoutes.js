const express = require("express");
const Customer = require("../models/Customer");
const { AppError } = require("../middleware/errorHandler");

const router = express.Router();

router.get("/", async (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
  const filter = {};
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

router.post("/", async (req, res) => {
  const { name = "", phone, lead } = req.body || {};
  if (!phone) throw new AppError("Phone is required", 400, "VALIDATION_ERROR");
  const customer = await Customer.create({ name: String(name).trim(), phone: String(phone).trim(), lead: lead || undefined });
  res.status(201).json({ success: true, data: customer });
});

router.get("/:id", async (req, res) => {
  const customer = await Customer.findById(req.params.id).populate("lead");
  if (!customer) throw new AppError("Customer not found", 404, "CUSTOMER_NOT_FOUND");
  res.status(200).json({ success: true, data: customer });
});

router.put("/:id", async (req, res) => {
  const allowed = ["name", "phone", "lead", "providerCustomerId"];
  const unexpected = Object.keys(req.body || {}).filter((key) => !allowed.includes(key));
  if (unexpected.length) throw new AppError(`Unexpected fields: ${unexpected.join(", ")}`, 400, "VALIDATION_ERROR");
  const customer = await Customer.findByIdAndUpdate(req.params.id, req.body, { returnDocument: "after", runValidators: true }).populate("lead");
  if (!customer) throw new AppError("Customer not found", 404, "CUSTOMER_NOT_FOUND");
  res.status(200).json({ success: true, data: customer });
});

router.delete("/:id", async (req, res) => {
  const customer = await Customer.findByIdAndDelete(req.params.id);
  if (!customer) throw new AppError("Customer not found", 404, "CUSTOMER_NOT_FOUND");
  res.status(200).json({ success: true, message: "Customer deleted successfully" });
});

module.exports = router;
