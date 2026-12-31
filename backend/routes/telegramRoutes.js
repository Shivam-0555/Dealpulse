const crypto = require("node:crypto");
const express = require("express");
const Company = require("../models/Company");
const Customer = require("../models/Customer");
const Conversation = require("../models/Conversation");
const TelegramIntegration = require("../models/TelegramIntegration");
const TelegramUpdate = require("../models/TelegramUpdate");
const { AppError } = require("../middleware/errorHandler");
const { requireAuth } = require("../middleware/auth");
const { requireCompanyMembership, visibleConversationFilter } = require("../middleware/tenantAccess");
const { requireRole } = require("../middleware/rbac");
const telegramService = require("../services/telegramService");

const router = express.Router();
const hashToken = (token) => crypto.createHash("sha256").update(String(token)).digest("hex");
const constantTimeEqual = (left, right) => {
  const leftBuffer = Buffer.from(String(left || ""));
  const rightBuffer = Buffer.from(String(right || ""));
  return leftBuffer.length === rightBuffer.length &&
    crypto.timingSafeEqual(leftBuffer, rightBuffer);
};
const validId = (value) => /^[a-f\d]{24}$/i.test(String(value || ""));
const nameFromTelegram = (user = {}) =>
  [user.first_name, user.last_name].filter(Boolean).join(" ").trim() ||
  (user.username ? `@${user.username}` : "Telegram contact");

const processInboundUpdate = async (integration, update) => {
  const message = update.message || update.edited_message;
  const text = typeof message?.text === "string" ? message.text.trim() : "";
  const chatId = message?.chat?.id;
  if (!text || text.length > 5000 || chatId === undefined || !/^-?\d+$/.test(String(chatId))) {
    return { ignored: true };
  }
  const companyId = integration.companyId;
  const providerCustomerId = `telegram:${chatId}`;
  const customer = await Customer.findOneAndUpdate(
    { companyId, providerCustomerId },
    {
      $set: { name: nameFromTelegram(message.from) },
      $setOnInsert: {
        companyId,
        providerCustomerId,
        phone: providerCustomerId,
        assignedTo: null,
      },
    },
    { returnDocument: "after", upsert: true, runValidators: true }
  );
  const conversationFilter = {
    companyId,
    providerIntegrationId: integration._id,
    providerConversationId: String(chatId),
  };
  let conversation;
  try {
    conversation = await Conversation.findOneAndUpdate(
      conversationFilter,
      {
        $setOnInsert: {
          companyId,
          customer: customer._id,
          providerIntegrationId: integration._id,
          providerConversationId: String(chatId),
          assignedTo: null,
        },
        $set: { channel: "telegram", provider: "telegram" },
      },
      { returnDocument: "after", upsert: true, runValidators: true }
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
    conversation = await Conversation.findOne(conversationFilter);
    if (!conversation) throw error;
  }

  const externalId = `telegram:${chatId}:${message.message_id}`;
  const updateResult = await Conversation.updateOne(
    { _id: conversation._id, "messages.externalId": { $ne: externalId } },
    {
      $push: {
        messages: {
          externalId,
          direction: "inbound",
          text,
          status: "received",
          raw: { updateId: update.update_id, messageId: message.message_id },
        },
      },
    }
  );
  return {
    ignored: false,
    duplicate: updateResult.modifiedCount === 0,
    conversationId: String(conversation._id),
    customerId: String(customer._id),
  };
};

router.post("/webhook/:integrationId", async (req, res) => {
  if (!validId(req.params.integrationId)) {
    throw new AppError("Telegram integration not found", 404, "INTEGRATION_NOT_FOUND");
  }
  const integration = await TelegramIntegration.findOne({
    _id: req.params.integrationId,
    status: "active",
  }).select("+webhookSecretHash");
  if (!integration) {
    throw new AppError("Telegram integration not found", 404, "INTEGRATION_NOT_FOUND");
  }
  const secretHeader = req.get("x-telegram-bot-api-secret-token");
  if (!secretHeader || !constantTimeEqual(hashToken(secretHeader), integration.webhookSecretHash)) {
    throw new AppError("Invalid Telegram webhook secret", 403, "FORBIDDEN");
  }
  if (!(await Company.exists({ _id: integration.companyId }))) {
    throw new AppError("Telegram integration workspace no longer exists", 503, "INTEGRATION_NOT_CONFIGURED");
  }
  const updateId = req.body?.update_id;
  if (!Number.isSafeInteger(updateId) || updateId < 0) {
    throw new AppError("Telegram update id is invalid", 400, "VALIDATION_ERROR");
  }

  let claim;
  try {
    claim = await TelegramUpdate.create({
      integrationId: integration._id,
      companyId: integration.companyId,
      updateId,
      status: "processing",
      expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    });
  } catch (error) {
    if (error.code !== 11000) throw error;
    const existing = await TelegramUpdate.findOne({
      integrationId: integration._id,
      updateId,
    }).select("_id status");
    if (existing?.status === "completed") {
      return res.status(200).json({ success: true, data: { duplicate: true } });
    }
    throw new AppError("Telegram update is already processing; retry delivery", 503, "WEBHOOK_RETRY");
  }

  try {
    const result = await processInboundUpdate(integration, req.body);
    claim.status = "completed";
    await claim.save();
    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    await TelegramUpdate.deleteOne({ _id: claim._id, status: "processing" });
    throw error;
  }
});

router.get(
  "/integrations",
  requireAuth,
  requireCompanyMembership,
  requireRole("company_admin"),
  async (req, res) => {
    const integrations = await TelegramIntegration.find({ companyId: req.user.companyId })
      .select("_id botUsername status createdAt updatedAt lastError")
      .sort({ createdAt: -1 });
    res.status(200).json({ success: true, data: integrations });
  }
);

router.post(
  "/integrations",
  requireAuth,
  requireCompanyMembership,
  requireRole("company_admin"),
  async (req, res) => {
    const unexpected = Object.keys(req.body || {}).filter((key) => key !== "botToken");
    if (unexpected.length) {
      throw new AppError(`Unexpected fields: ${unexpected.join(", ")}`, 400, "VALIDATION_ERROR");
    }
    const botToken = typeof req.body?.botToken === "string" ? req.body.botToken.trim() : "";
    if (botToken.length < 20 || botToken.length > 256 || /\s/.test(botToken)) {
      throw new AppError("A valid Telegram bot token is required", 400, "VALIDATION_ERROR");
    }
    const encryptedToken = telegramService.encryptBotToken(botToken);
    const integration = await TelegramIntegration.create({
      companyId: req.user.companyId,
      createdBy: req.user.id,
      ...encryptedToken,
      webhookSecretHash: hashToken(crypto.randomBytes(32).toString("hex")),
      status: "pending",
    });
    const secretToken = crypto.randomBytes(32).toString("hex");
    integration.webhookSecretHash = hashToken(secretToken);
    try {
      const bot = await telegramService.getMe(botToken);
      await telegramService.setWebhook(botToken, integration._id, secretToken);
      integration.botUsername = typeof bot?.username === "string" ? bot.username : "";
      integration.status = "active";
      integration.lastError = "";
      await integration.save();
    } catch (error) {
      integration.status = "failed";
      integration.lastError = error.code || "TELEGRAM_SETUP_FAILED";
      await integration.save();
      throw error;
    }
    res.status(201).json({
      success: true,
      data: {
        id: integration._id,
        botUsername: integration.botUsername,
        status: integration.status,
      },
    });
  }
);

router.post(
  "/integrations/:id/activate",
  requireAuth,
  requireCompanyMembership,
  requireRole("company_admin"),
  async (req, res) => {
    if (!validId(req.params.id)) throw new AppError("Telegram integration not found", 404, "INTEGRATION_NOT_FOUND");
    const integration = await TelegramIntegration.findOne({
      _id: req.params.id,
      companyId: req.user.companyId,
    }).select("+botTokenCiphertext +botTokenIv +botTokenTag");
    if (!integration) throw new AppError("Telegram integration not found", 404, "INTEGRATION_NOT_FOUND");
    const botToken = telegramService.decryptBotToken(integration);
    const secretToken = crypto.randomBytes(32).toString("hex");
    integration.webhookSecretHash = hashToken(secretToken);
    integration.status = "pending";
    await integration.save();
    try {
      const bot = await telegramService.getMe(botToken);
      await telegramService.setWebhook(botToken, integration._id, secretToken);
      integration.botUsername = typeof bot?.username === "string" ? bot.username : "";
      integration.status = "active";
      integration.lastError = "";
      await integration.save();
    } catch (error) {
      integration.status = "failed";
      integration.lastError = error.code || "TELEGRAM_SETUP_FAILED";
      await integration.save();
      throw error;
    }
    res.status(200).json({
      success: true,
      data: { id: integration._id, botUsername: integration.botUsername, status: integration.status },
    });
  }
);

router.delete(
  "/integrations/:id",
  requireAuth,
  requireCompanyMembership,
  requireRole("company_admin"),
  async (req, res) => {
    if (!validId(req.params.id)) throw new AppError("Telegram integration not found", 404, "INTEGRATION_NOT_FOUND");
    const integration = await TelegramIntegration.findOne({
      _id: req.params.id,
      companyId: req.user.companyId,
    }).select("+botTokenCiphertext +botTokenIv +botTokenTag");
    if (!integration) throw new AppError("Telegram integration not found", 404, "INTEGRATION_NOT_FOUND");
    await telegramService.deleteWebhook(telegramService.decryptBotToken(integration));
    await TelegramIntegration.deleteOne({ _id: integration._id, companyId: req.user.companyId });
    res.status(200).json({ success: true, message: "Telegram integration removed" });
  }
);

router.post(
  "/conversations/:id/messages",
  requireAuth,
  requireCompanyMembership,
  requireRole("sales_executive", "sales_manager", "company_admin"),
  async (req, res) => {
    const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
    if (!text || text.length > 5000) {
      throw new AppError("Message must contain 1 to 5000 characters", 400, "VALIDATION_ERROR");
    }
    const conversation = await Conversation.findOne({
      ...(await visibleConversationFilter(req)),
      _id: req.params.id,
    });
    if (!conversation) throw new AppError("Conversation not found", 404, "CONVERSATION_NOT_FOUND");
    if (conversation.provider !== "telegram" || !conversation.providerIntegrationId) {
      throw new AppError("Conversation is not connected to Telegram", 409, "INVALID_CONVERSATION");
    }
    const integration = await TelegramIntegration.findOne({
      _id: conversation.providerIntegrationId,
      companyId: req.user.companyId,
      status: "active",
    }).select("+botTokenCiphertext +botTokenIv +botTokenTag");
    if (!integration) throw new AppError("Telegram integration is unavailable", 409, "INTEGRATION_NOT_CONFIGURED");
    const result = await telegramService.sendMessage(
      telegramService.decryptBotToken(integration),
      conversation.providerConversationId,
      text
    );
    conversation.messages.push({
      externalId: `telegram:${conversation.providerConversationId}:${result.message_id}`,
      direction: "outbound",
      text,
      status: "sent",
      raw: { messageId: result.message_id },
    });
    await conversation.save();
    res.status(201).json({
      success: true,
      data: { conversationId: conversation._id, messageId: result.message_id, status: "sent" },
    });
  }
);

module.exports = router;
