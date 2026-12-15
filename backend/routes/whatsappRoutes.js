const express = require("express");
const axios = require("axios");
const crypto = require("crypto");
const router = express.Router();
const Customer = require("../models/Customer");
const Conversation = require("../models/Conversation");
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

router.get("/conversations", apiAuth, async (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
  const [conversations, total] = await Promise.all([
    Conversation.find()
      .populate("customer")
      .sort({ updatedAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
    Conversation.countDocuments(),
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
  );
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
  if (!["active", "closed", "pending"].includes(req.body?.status)) {
    throw new AppError("Status must be active, closed, or pending", 400, "VALIDATION_ERROR");
  }
  const conversation = await Conversation.findByIdAndUpdate(
    req.params.id,
    { status: req.body.status },
    { returnDocument: "after", runValidators: true }
  ).populate("customer");
  if (!conversation) {
    throw new AppError("Conversation not found", 404, "CONVERSATION_NOT_FOUND");
  }
  res.status(200).json({ success: true, data: conversation });
});

module.exports = router;
