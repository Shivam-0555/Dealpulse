const express = require("express");
const axios = require("axios");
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
  const body = req.body || {};
  const entry = body.entry?.[0];
  const change = entry?.changes?.[0]?.value;
  const message = change?.messages?.[0];
  const contact = change?.contacts?.[0];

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
    { new: true, upsert: true, runValidators: true }
  );

  let conversation = await Conversation.findOne({ customer: customer._id });
  if (!conversation) {
    conversation = await Conversation.create({
      customer: customer._id,
      provider: body.object || "generic",
    });
  }

  conversation.messages.push({
    externalId: message?.id || body.messageId || "",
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
  const { to, text, customerId, conversationId } = req.body;
  if (!to || !text) {
    throw new AppError(
      "to and text are required",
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

  let customer = customerId
    ? await Customer.findById(customerId)
    : await Customer.findOne({ phone: String(to) });

  if (!customer) {
    customer = await Customer.create({ phone: String(to) });
  }

  let conversation = conversationId
    ? await Conversation.findById(conversationId)
    : await Conversation.findOne({ customer: customer._id });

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

module.exports = router;
