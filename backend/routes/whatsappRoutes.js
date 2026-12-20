const express = require("express");
const axios = require("axios");
const crypto = require("crypto");
const router = express.Router();
const Customer = require("../models/Customer");
const Conversation = require("../models/Conversation");
const Lead = require("../models/Lead");
const apiAuth = require("../middleware/auth");
const { AppError } = require("../middleware/errorHandler");

router.get("/webhook", (req, res) => {
  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];

  if (
    mode === "subscribe" &&
    process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN &&
    token === process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN
  ) {
    return res.status(200).send(challenge);
  }

  throw new AppError("Webhook verification failed", 403, "FORBIDDEN");
});

router.post("/webhook", async (req, res) => {
  const appSecret = process.env.WHATSAPP_APP_SECRET;
  if (appSecret) {
    const signature = req.get("x-hub-signature-256");
    const digest = `sha256=${crypto
      .createHmac("sha256", appSecret)
      .update(req.rawBody || JSON.stringify(req.body))
      .digest("hex")}`;
    if (
      !signature ||
      signature.length !== digest.length ||
      !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(digest))
    ) {
      throw new AppError("Invalid webhook signature", 403, "FORBIDDEN");
    }
  }
  const body = req.body || {};
  const entry = body.entry?.[0];
  const change = entry?.changes?.[0]?.value;
  const message = change?.messages?.[0];
  const contact = change?.contacts?.[0];
  const statusUpdate = change?.statuses?.[0];
  if (statusUpdate?.id) {
    const conversation = await Conversation.findOne({
      "messages.externalId": statusUpdate.id,
    });
    if (conversation) {
      const messageRecord = conversation.messages.find(
        (item) => item.externalId === statusUpdate.id
      );
      if (messageRecord) {
        messageRecord.status = statusUpdate.status || "unknown";
        await conversation.save();
      }
    }
    return res.status(200).json({
      success: true,
      message: "WhatsApp delivery status processed",
      data: { status: statusUpdate.status || "unknown" },
    });
  }

  const phone =
    message?.from ||
    body.phone ||
    body.from ||
    null;
  if (!phone) {
    throw new AppError(
      "Webhook payload does not contain a customer phone",
      400,
      "VALIDATION_ERROR"
    );
  }

  const text =
    message?.text?.body ||
    body.text ||
    body.message ||
    "";

  const customer = await Customer.findOneAndUpdate(
    { phone: String(phone) },
    {
      $set: {
        name: contact?.profile?.name || body.name || "",
      },
      $setOnInsert: {
        phone: String(phone),
      },
    },
    { returnDocument: "after", upsert: true, runValidators: true }
  );

  let conversation = await Conversation.findOne({ customer: customer._id });
  if (!conversation) {
    conversation = await Conversation.create({
      customer: customer._id,
      provider: body.object || "generic",
    });
  }

  const externalId = message?.id || body.messageId || "";
  if (externalId && conversation.messages.some((item) => item.externalId === externalId)) {
    return res.status(200).json({
      success: true,
      message: "WhatsApp webhook event already processed",
      data: { customerId: customer._id, conversationId: conversation._id, duplicate: true },
    });
  }

  conversation.messages.push({
    externalId,
    direction: "inbound",
    text: String(text),
    status: "received",
    raw: body,
  });
  await conversation.save();

  res.status(200).json({
    success: true,
    message: "WhatsApp webhook processed",
    data: {
      customerId: customer._id,
      conversationId: conversation._id,
    },
  });
});

router.post("/send", apiAuth, async (req, res) => {
  const { to, text, customerId, conversationId } = req.body || {};
  if (!to || !text) {
    throw new AppError(
      "to and text are required",
      400,
      "VALIDATION_ERROR"
    );
  }

  let conversation = conversationId
    ? await Conversation.findById(conversationId)
    : null;
  if (conversationId && !conversation) {
    throw new AppError("Conversation not found", 404, "CONVERSATION_NOT_FOUND");
  }

  let customer = customerId
    ? await Customer.findById(customerId)
    : conversation
      ? await Customer.findById(conversation.customer)
      : await Customer.findOne({ phone: String(to) });
  if (customerId && !customer) {
    throw new AppError("Customer not found", 404, "CUSTOMER_NOT_FOUND");
  }
  if (!customer && conversation) {
    throw new AppError("Conversation customer not found", 409, "INVALID_CONVERSATION");
  }
  if (
    conversation &&
    String(conversation.customer) !== String(customer._id)
  ) {
    throw new AppError(
      "Conversation does not belong to the selected customer",
      400,
      "VALIDATION_ERROR"
    );
  }
  if (customer && String(customer.phone) !== String(to)) {
    throw new AppError(
      "Recipient phone does not match the selected customer",
      400,
      "VALIDATION_ERROR"
    );
  }

  if (!process.env.WHATSAPP_API_URL) {
    throw new AppError(
      "WHATSAPP_API_URL is required",
      503,
      "INTEGRATION_NOT_CONFIGURED"
    );
  }

  const response = await axios.post(
    process.env.WHATSAPP_API_URL,
    {
      to: String(to),
      text: String(text),
    },
    {
      headers: {
        Authorization: process.env.WHATSAPP_API_TOKEN
          ? `Bearer ${process.env.WHATSAPP_API_TOKEN}`
          : undefined,
        "Content-Type": "application/json",
      },
      timeout: Number(process.env.WHATSAPP_TIMEOUT_MS) || 10000,
    }
  );

  if (!customer) {
    customer = await Customer.create({ phone: String(to) });
  }

  if (!conversation) {
    conversation = await Conversation.findOne({ customer: customer._id });
  }

  if (!conversation) {
    conversation = await Conversation.create({
      customer: customer._id,
      provider: process.env.WHATSAPP_PROVIDER || "generic",
    });
  }

  conversation.messages.push({
    externalId: response.data?.messages?.[0]?.id || response.data?.id || "",
    direction: "outbound",
    text: String(text),
    status: "sent",
    raw: response.data,
  });
  await conversation.save();

  res.status(200).json({
    success: true,
    message: "WhatsApp message sent",
    data: {
      providerResponse: response.data,
      conversationId: conversation._id,
    },
  });
});

const normalizeStatus = (status) => {
  const normalized = String(status || "").trim().toLowerCase();
  if (normalized === "open" || normalized === "active") return "Open";
  if (normalized === "pending") return "Pending";
  if (normalized === "closed") return "Closed";
  throw new AppError("Status must be Open, Pending, or Closed", 400, "VALIDATION_ERROR");
};

router.post("/conversations", apiAuth, async (req, res) => {
  const { customerId, leadId, subject = "", status = "Open" } = req.body || {};
  if (!customerId) {
    throw new AppError("customerId is required", 400, "VALIDATION_ERROR");
  }
  if (!/^[a-f\d]{24}$/i.test(String(customerId))) {
    throw new AppError("Customer id is invalid", 400, "VALIDATION_ERROR");
  }
  if (leadId !== undefined && leadId !== null && leadId !== "" && !/^[a-f\d]{24}$/i.test(String(leadId))) {
    throw new AppError("Lead id is invalid", 400, "VALIDATION_ERROR");
  }
  if (typeof subject !== "string" || subject.trim().length > 160) {
    throw new AppError("Subject cannot exceed 160 characters", 400, "VALIDATION_ERROR");
  }
  const customer = await Customer.findById(customerId);
  if (!customer) throw new AppError("Customer not found", 404, "CUSTOMER_NOT_FOUND");
  let lead = null;
  if (leadId) {
    lead = await Lead.findById(leadId);
    if (!lead) throw new AppError("Lead not found", 404, "LEAD_NOT_FOUND");
  } else if (customer.lead) {
    lead = await Lead.findById(customer.lead);
  }

  const existing = await Conversation.findOne({
    customer: customer._id,
    status: { $in: ["Open", "active"] },
  })
    .populate("customer")
    .populate("lead");
  if (existing) {
    return res.status(200).json({
      success: true,
      message: "An open CRM conversation already exists",
      data: existing,
      duplicate: true,
    });
  }

  const conversation = await Conversation.create({
    customer: customer._id,
    lead: lead?._id || null,
    subject: subject.trim(),
    channel: "crm",
    provider: "manual",
    status: normalizeStatus(status),
  });
  await conversation.populate("customer");
  await conversation.populate("lead");
  res.status(201).json({
    success: true,
    message: "Conversation created successfully",
    data: conversation,
  });
});

router.get("/conversations", apiAuth, async (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
  const filter = {};
  if (req.query.status) {
    const status = normalizeStatus(req.query.status);
    filter.status = {
      Open: { $in: ["Open", "active"] },
      Pending: { $in: ["Pending", "pending"] },
      Closed: { $in: ["Closed", "closed"] },
    }[status];
  }
  if (req.query.customerId) {
    if (!/^[a-f\d]{24}$/i.test(String(req.query.customerId))) {
      throw new AppError("Customer id is invalid", 400, "VALIDATION_ERROR");
    }
    filter.customer = req.query.customerId;
  }
  if (req.query.leadId) {
    if (!/^[a-f\d]{24}$/i.test(String(req.query.leadId))) {
      throw new AppError("Lead id is invalid", 400, "VALIDATION_ERROR");
    }
    filter.lead = req.query.leadId;
  }
  const search = String(req.query.search || "").trim();
  if (search) {
    const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const matchingCustomers = await Customer.find({
      $or: [
        { name: { $regex: escaped, $options: "i" } },
        { phone: { $regex: escaped, $options: "i" } },
      ],
    }).select("_id");
    const matchingLeads = await Lead.find({
      $or: [
        { name: { $regex: escaped, $options: "i" } },
        { company: { $regex: escaped, $options: "i" } },
        { email: { $regex: escaped, $options: "i" } },
      ],
    }).select("_id");
    filter.$or = [
      { customer: { $in: matchingCustomers.map((item) => item._id) } },
      { lead: { $in: matchingLeads.map((item) => item._id) } },
      { subject: { $regex: escaped, $options: "i" } },
      { "messages.text": { $regex: escaped, $options: "i" } },
    ];
  }
  const [conversations, total] = await Promise.all([
    Conversation.find(filter)
      .populate("customer")
      .populate("lead")
      .sort({ updatedAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
    Conversation.countDocuments(filter),
  ]);

  res.status(200).json({
    success: true,
    data: conversations,
    pagination: {
      page,
      limit,
      total,
      pages: Math.ceil(total / limit),
    },
  });
});

router.get("/conversations/:id", apiAuth, async (req, res) => {
  const conversation = await Conversation.findById(req.params.id).populate(
    "customer"
  ).populate("lead");
  if (!conversation) {
    throw new AppError(
      "Conversation not found",
      404,
      "CONVERSATION_NOT_FOUND"
    );
  }

  res.status(200).json({
    success: true,
    data: conversation,
  });
});

router.put("/conversations/:id", apiAuth, async (req, res) => {
  const allowed = ["status", "subject", "leadId"];
  const unexpected = Object.keys(req.body || {}).filter((key) => !allowed.includes(key));
  if (unexpected.length) {
    throw new AppError(`Unexpected fields: ${unexpected.join(", ")}`, 400, "VALIDATION_ERROR");
  }
  if (!req.body?.status && !req.body?.subject && req.body?.leadId === undefined) {
    throw new AppError("At least one field is required", 400, "VALIDATION_ERROR");
  }
  const updates = {};
  if (req.body.status !== undefined) updates.status = normalizeStatus(req.body.status);
  if (req.body.subject !== undefined) {
    if (typeof req.body.subject !== "string" || req.body.subject.length > 160) {
      throw new AppError("Subject cannot exceed 160 characters", 400, "VALIDATION_ERROR");
    }
    updates.subject = req.body.subject.trim();
  }
  if (req.body.leadId !== undefined) {
    if (req.body.leadId && !/^[a-f\d]{24}$/i.test(String(req.body.leadId))) {
      throw new AppError("Lead id is invalid", 400, "VALIDATION_ERROR");
    }
    if (req.body.leadId) {
      const lead = await Lead.findById(req.body.leadId);
      if (!lead) throw new AppError("Lead not found", 404, "LEAD_NOT_FOUND");
    }
    updates.lead = req.body.leadId || null;
  }
  const conversation = await Conversation.findByIdAndUpdate(
    req.params.id,
    updates,
    { returnDocument: "after", runValidators: true }
  ).populate("customer").populate("lead");
  if (!conversation) {
    throw new AppError("Conversation not found", 404, "CONVERSATION_NOT_FOUND");
  }
  res.status(200).json({ success: true, data: conversation });
});

router.post("/conversations/:id/messages", apiAuth, async (req, res) => {
  const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
  if (!text) throw new AppError("Message text is required", 400, "VALIDATION_ERROR");
  if (text.length > 5000) throw new AppError("Message cannot exceed 5000 characters", 400, "VALIDATION_ERROR");
  const conversation = await Conversation.findById(req.params.id).populate("customer").populate("lead");
  if (!conversation) throw new AppError("Conversation not found", 404, "CONVERSATION_NOT_FOUND");
  conversation.messages.push({
    direction: "outbound",
    text,
    status: "manual",
  });
  conversation.status = conversation.status === "Closed" || conversation.status === "closed" ? "Closed" : "Open";
  await conversation.save();
  await conversation.populate("customer");
  await conversation.populate("lead");
  res.status(201).json({
    success: true,
    message: "Manual message added",
    data: conversation,
  });
});

router.delete("/conversations/:id", apiAuth, async (req, res) => {
  const conversation = await Conversation.findByIdAndDelete(req.params.id);
  if (!conversation) throw new AppError("Conversation not found", 404, "CONVERSATION_NOT_FOUND");
  res.status(200).json({
    success: true,
    message: "Conversation deleted successfully",
  });
});

module.exports = router;
