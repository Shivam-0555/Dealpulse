const express = require("express");
const router = express.Router();
const Customer = require("../models/Customer");
const Conversation = require("../models/Conversation");
const Lead = require("../models/Lead");
const Company = require("../models/Company");
const apiAuth = require("../middleware/auth");
const { AppError } = require("../middleware/errorHandler");
const whatsappService = require("../services/whatsappService");
const {
  requireCompanyMembership,
  requireVisibleLead,
  visibleCustomerFilter,
  visibleConversationFilter,
} = require("../middleware/tenantAccess");
const { requireRole } = require("../middleware/rbac");

const webhookCompanyId = () =>
  process.env.WHATSAPP_COMPANY_ID && /^[a-f\d]{24}$/i.test(process.env.WHATSAPP_COMPANY_ID)
    ? process.env.WHATSAPP_COMPANY_ID
    : null;

router.post("/webhook", async (req, res) => {
  const configuration = whatsappService.getWhatsAppConfiguration();
  if (!configuration.webhook.configured) {
    throw new AppError(
      "Twilio webhook signature validation is not configured",
      503,
      "INTEGRATION_NOT_CONFIGURED",
      { missing: configuration.webhook.missing }
    );
  }

  const webhookUrl = process.env.TWILIO_WEBHOOK_URL.trim();
  const body = req.body || {};
  if (!whatsappService.validateTwilioWebhook(
    req.get("x-twilio-signature"),
    webhookUrl,
    body
  )) {
    throw new AppError("Invalid webhook signature", 403, "FORBIDDEN");
  }
  const companyId = webhookCompanyId();
  if (!companyId) {
    throw new AppError(
      "WhatsApp webhook tenant mapping is not configured",
      503,
      "INTEGRATION_NOT_CONFIGURED",
      { missing: ["WHATSAPP_COMPANY_ID"] }
    );
  }
  const company = await Company.findById(companyId).select("_id");
  if (!company) {
    throw new AppError(
      "WhatsApp webhook tenant mapping does not reference an existing company",
      503,
      "INTEGRATION_NOT_CONFIGURED"
    );
  }

  if (body.MessageSid && body.MessageStatus) {
    const conversation = await Conversation.findOne({
      "messages.externalId": body.MessageSid,
      companyId,
    });
    const messageRecord = conversation?.messages.find(
      (item) => item.externalId === body.MessageSid
    );
    const status = whatsappService.normalizeTwilioStatus(body.MessageStatus);
    if (messageRecord) {
      messageRecord.status = status;
      messageRecord.raw = {
        ...(messageRecord.raw && typeof messageRecord.raw === "object"
          ? messageRecord.raw
          : {}),
        statusCallback: body,
      };
      await conversation.save();
    }
    return res.status(200).json({
      success: true,
      message: "WhatsApp delivery status processed",
      data: {
        status,
        ...(body.ErrorCode ? { errorCode: String(body.ErrorCode) } : {}),
      },
    });
  }

  const phone = String(body.From || "").replace(/^whatsapp:/i, "");
  if (!whatsappService.isValidWhatsAppNumber(phone)) {
    throw new AppError(
      "Webhook payload does not contain a valid customer phone number",
      400,
      "VALIDATION_ERROR"
    );
  }

  const customer = await Customer.findOneAndUpdate(
    { phone, companyId },
    {
      $set: { name: body.ProfileName || "" },
      $setOnInsert: {
        phone,
        companyId,
      },
    },
    { returnDocument: "after", upsert: true, runValidators: true }
  );
  let conversation = await Conversation.findOne({
    customer: customer._id,
    companyId,
  });
  if (!conversation) {
    conversation = await Conversation.create({
      customer: customer._id,
      channel: "whatsapp",
      provider: "twilio",
      companyId,
    });
  }

  const externalId = body.MessageSid || body.SmsMessageSid || "";
  if (externalId && conversation.messages.some((item) => item.externalId === externalId)) {
    return res.status(200).json({
      success: true,
      message: "WhatsApp webhook event already processed",
      data: { customerId: customer._id, conversationId: conversation._id, duplicate: true },
    });
  }
  conversation.channel = "whatsapp";
  conversation.provider = "twilio";
  conversation.messages.push({
    externalId,
    direction: "inbound",
    text: String(body.Body || ""),
    status: "received",
    raw: body,
  });
  await conversation.save();
  return res.status(200).json({
    success: true,
    message: "WhatsApp webhook processed",
    data: { customerId: customer._id, conversationId: conversation._id },
  });
});

router.use(apiAuth, requireCompanyMembership);

router.get("/status", (req, res) => {
  res.status(200).json({
    success: true,
    data: whatsappService.getWhatsAppConfiguration(),
  });
});

router.post("/send", requireRole("sales_executive", "sales_manager", "company_admin"), async (req, res) => {
  const { to, text, customerId, conversationId } = req.body || {};
  if (typeof to !== "string" || !to.trim() || typeof text !== "string" || !text.trim()) {
    throw new AppError(
      "to must be a phone number and text must be a non-empty string",
      400,
      "VALIDATION_ERROR"
    );
  }
  const recipientPhone = whatsappService.normalizeWhatsAppNumber(to);
  if (!whatsappService.isValidWhatsAppNumber(recipientPhone)) {
    throw new AppError(
      "Recipient must be a valid phone number. Use a valid 10-digit Indian mobile number (optionally with a leading 0) or an international E.164 number such as +14155552671.",
      400,
      "VALIDATION_ERROR"
    );
  }
  const messageText = text.trim();

  let conversation = conversationId
    ? (req.user?.companyId
        ? await Conversation.findOne({
            ...(await visibleConversationFilter(req)),
            _id: conversationId,
          })
        : await Conversation.findById(conversationId))
    : null;
  if (conversationId && !conversation) {
    throw new AppError("Conversation not found", 404, "CONVERSATION_NOT_FOUND");
  }

  let customer = customerId
    ? (req.user?.companyId
        ? await Customer.findOne({
            ...(await visibleCustomerFilter(req)),
            _id: customerId,
          })
        : await Customer.findById(customerId))
    : conversation
      ? (req.user?.companyId
          ? await Customer.findOne({
              ...(await visibleCustomerFilter(req)),
              _id: conversation.customer,
            })
          : await Customer.findById(conversation.customer))
    : await Customer.findOne({
      ...(await visibleCustomerFilter(req)),
        phone: {
          $in: [recipientPhone, to.trim().replace(/^whatsapp:/i, "").trim()],
        },
    });
  if (customerId && !customer) {
    throw new AppError("Customer not found", 404, "CUSTOMER_NOT_FOUND");
  }
  if (!customer && conversation) {
    customer = await Customer.findOne({
      ...(await visibleCustomerFilter(req)),
      _id: conversation.customer,
    });
    if (!customer) throw new AppError("Conversation customer not found", 409, "INVALID_CONVERSATION");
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
  if (
    customer &&
    whatsappService.normalizeWhatsAppNumber(customer.phone) !== recipientPhone
  ) {
    throw new AppError(
      "Recipient phone does not match the selected customer",
      400,
      "VALIDATION_ERROR"
    );
  }

  const configuration = whatsappService.getWhatsAppConfiguration();
  if (!configuration.outbound.configured) {
    throw new AppError(
      `Twilio WhatsApp is not configured. Set ${configuration.outbound.missing.join(", ")}.`,
      503,
      "INTEGRATION_NOT_CONFIGURED",
      { missing: configuration.outbound.missing }
    );
  }

  const response = await whatsappService.sendWhatsAppMessage({
    to: recipientPhone,
    text: messageText,
  });

  if (!customer) {
    customer = await Customer.create({
      phone: recipientPhone,
      ...(req.user?.companyId ? { companyId: req.user.companyId } : {}),
      assignedTo: req.user?.id || null,
    });
  }

  if (!conversation) {
    conversation = await Conversation.findOne({
      ...(await visibleConversationFilter(req)),
      customer: customer._id,
    });
  }

  if (!conversation) {
    conversation = await Conversation.create({
      customer: customer._id,
      provider: configuration.provider,
      ...(req.user?.companyId ? { companyId: req.user.companyId } : {}),
      assignedTo: customer.assignedTo || req.user?.id || null,
    });
  }

  conversation.channel = "whatsapp";
  conversation.provider = configuration.provider;
  conversation.messages.push({
    externalId: response.data?.messages?.[0]?.id || response.data?.id || "",
    direction: "outbound",
    text: messageText,
    status: whatsappService.normalizeTwilioStatus(response.data?.status),
    raw: response.data,
  });
  await conversation.save();
  await conversation.populate({
    path: "customer",
    match: req.user?.companyId ? { companyId: req.user.companyId } : {},
  });
  await conversation.populate({
    path: "lead",
    match: req.user?.companyId ? { companyId: req.user.companyId } : {},
  });

  res.status(200).json({
    success: true,
    message: "Twilio accepted the message; delivery confirmation is pending",
    data: {
      providerResponse: response.data,
      conversationId: conversation._id,
      conversation,
      deliveryStatus: "pending",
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

router.post("/conversations", requireRole("sales_executive", "sales_manager", "company_admin"), async (req, res) => {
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
  const customer = req.user?.companyId
    ? await Customer.findOne({ ...(await visibleCustomerFilter(req)), _id: customerId })
    : await Customer.findById(customerId);
  if (!customer) throw new AppError("Customer not found", 404, "CUSTOMER_NOT_FOUND");
  let lead = null;
  if (leadId) {
    lead = await requireVisibleLead(req, leadId);
  } else if (customer.lead) {
    lead = await requireVisibleLead(req, customer.lead);
  }

  const existing = await Conversation.findOne({
    ...(req.user?.companyId ? { companyId: req.user.companyId } : {}),
    customer: customer._id,
    status: { $in: ["Open", "active"] },
  })
    .populate({ path: "customer", match: req.user?.companyId ? { companyId: req.user.companyId } : {} })
    .populate({ path: "lead", match: req.user?.companyId ? { companyId: req.user.companyId } : {} });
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
    ...(req.user?.companyId ? { companyId: req.user.companyId } : {}),
    assignedTo: lead?.assignedTo || customer.assignedTo || req.user?.id || null,
  });
  await conversation.populate({
    path: "customer",
    match: req.user?.companyId ? { companyId: req.user.companyId } : {},
  });
  await conversation.populate({
    path: "lead",
    match: req.user?.companyId ? { companyId: req.user.companyId } : {},
  });
  res.status(201).json({
    success: true,
    message: "Conversation created successfully",
    data: conversation,
  });
});

router.get("/conversations", async (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
  const filter = await visibleConversationFilter(req);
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
    const companyScope = req.user?.companyId ? { companyId: req.user.companyId } : {};
    const matchingCustomers = await Customer.find({ ...companyScope,
      $or: [
        { name: { $regex: escaped, $options: "i" } },
        { phone: { $regex: escaped, $options: "i" } },
      ],
    }).select("_id");
    const matchingLeads = await Lead.find({
      ...companyScope,
      $or: [
        { name: { $regex: escaped, $options: "i" } },
        { company: { $regex: escaped, $options: "i" } },
        { email: { $regex: escaped, $options: "i" } },
      ],
    }).select("_id");
    const textMatch = [
      { customer: { $in: matchingCustomers.map((item) => item._id) } },
      { lead: { $in: matchingLeads.map((item) => item._id) } },
      { subject: { $regex: escaped, $options: "i" } },
      { "messages.text": { $regex: escaped, $options: "i" } },
    ];
    if (filter.$or) {
      filter.$and = [{ $or: filter.$or }, { $or: textMatch }];
      delete filter.$or;
    } else {
      filter.$or = textMatch;
    }
  }
  const [conversations, total] = await Promise.all([
    Conversation.find(filter)
      .populate({ path: "customer", match: req.user?.companyId ? { companyId: req.user.companyId } : {} })
      .populate({ path: "lead", match: req.user?.companyId ? { companyId: req.user.companyId } : {} })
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

router.get("/conversations/:id", async (req, res) => {
  const conversation = req.user?.companyId
    ? await Conversation.findOne({ ...(await visibleConversationFilter(req)), _id: req.params.id })
        .populate({ path: "customer", match: { companyId: req.user.companyId } })
        .populate({ path: "lead", match: { companyId: req.user.companyId } })
    : await Conversation.findById(req.params.id).populate("customer").populate("lead");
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

router.put("/conversations/:id", requireRole("sales_executive", "sales_manager", "company_admin"), async (req, res) => {
  const allowed = ["status", "subject", "leadId"];
  const unexpected = Object.keys(req.body || {}).filter((key) => !allowed.includes(key));
  if (unexpected.length) {
    throw new AppError(`Unexpected fields: ${unexpected.join(", ")}`, 400, "VALIDATION_ERROR");
  }
  if (!req.body?.status && !req.body?.subject && req.body?.leadId === undefined) {
    throw new AppError("At least one field is required", 400, "VALIDATION_ERROR");
  }
  const updates = {};
  if (req.body.status !== undefined) {
    const normalizedStatus = normalizeStatus(req.body.status);
    const requestedStatus = String(req.body.status).trim();
    updates.status =
      requestedStatus === requestedStatus.toLowerCase() && normalizedStatus !== "Open"
        ? normalizedStatus.toLowerCase()
        : normalizedStatus;
  }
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
      await requireVisibleLead(req, req.body.leadId);
    }
    updates.lead = req.body.leadId || null;
  }
  const conversation = req.user?.companyId
    ? await Conversation.findOneAndUpdate(
    { ...(await visibleConversationFilter(req)), _id: req.params.id },
    updates,
    { returnDocument: "after", runValidators: true }
  ).populate({ path: "customer", match: { companyId: req.user.companyId } })
    .populate({ path: "lead", match: { companyId: req.user.companyId } })
    : await Conversation.findByIdAndUpdate(
        req.params.id,
        updates,
        { returnDocument: "after", runValidators: true }
      ).populate("customer").populate("lead");
  if (!conversation) {
    throw new AppError("Conversation not found", 404, "CONVERSATION_NOT_FOUND");
  }
  res.status(200).json({ success: true, data: conversation });
});

router.post("/conversations/:id/messages", requireRole("sales_executive", "sales_manager", "company_admin"), async (req, res) => {
  const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
  if (!text) throw new AppError("Message text is required", 400, "VALIDATION_ERROR");
  if (text.length > 5000) throw new AppError("Message cannot exceed 5000 characters", 400, "VALIDATION_ERROR");
  const conversation = req.user?.companyId
    ? await Conversation.findOne({ ...(await visibleConversationFilter(req)), _id: req.params.id })
        .populate({ path: "customer", match: { companyId: req.user.companyId } })
        .populate({ path: "lead", match: { companyId: req.user.companyId } })
    : await Conversation.findById(req.params.id).populate("customer").populate("lead");
  if (!conversation) throw new AppError("Conversation not found", 404, "CONVERSATION_NOT_FOUND");
  conversation.messages.push({
    direction: "outbound",
    text,
    status: "manual",
  });
  conversation.status = conversation.status === "Closed" || conversation.status === "closed" ? "Closed" : "Open";
  await conversation.save();
  await conversation.populate({
    path: "customer",
    match: req.user?.companyId ? { companyId: req.user.companyId } : {},
  });
  await conversation.populate({
    path: "lead",
    match: req.user?.companyId ? { companyId: req.user.companyId } : {},
  });
  res.status(201).json({
    success: true,
    message: "Manual message added",
    data: conversation,
  });
});

router.delete("/conversations/:id", requireRole("sales_manager", "company_admin"), async (req, res) => {
  const conversation = req.user?.companyId
    ? await Conversation.findOneAndDelete({ ...(await visibleConversationFilter(req)), _id: req.params.id })
    : await Conversation.findByIdAndDelete(req.params.id);
  if (!conversation) throw new AppError("Conversation not found", 404, "CONVERSATION_NOT_FOUND");
  res.status(200).json({
    success: true,
    message: "Conversation deleted successfully",
  });
});

module.exports = router;
