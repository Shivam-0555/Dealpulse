const twilio = require("twilio");
const { AppError } = require("../middleware/errorHandler");

const getProvider = () =>
  String(process.env.WHATSAPP_PROVIDER || "twilio").trim().toLowerCase();

const isE164Number = (address) => {
  const number = String(address || "").trim().replace(/^whatsapp:/i, "");
  return /^\+[1-9]\d{1,14}$/.test(number);
};

const normalizeWhatsAppNumber = (address) => {
  const number = String(address || "")
    .trim()
    .replace(/^whatsapp:/i, "");
  if (!/^\+?[\d\s().-]+$/.test(number)) return number;

  const compact = number.replace(/[()\s.-]/g, "");
  if (/^\+[1-9]\d{1,14}$/.test(compact)) return compact;
  if (/^[6-9]\d{9}$/.test(compact)) return `+91${compact}`;
  if (/^0[6-9]\d{9}$/.test(compact)) return `+91${compact.slice(1)}`;

  return compact;
};

const isHttpsUrl = (value) => {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
};

const getWhatsAppConfiguration = () => {
  const provider = getProvider();
  const missingOutbound = [];
  if (provider !== "twilio") {
    missingOutbound.push("WHATSAPP_PROVIDER (must be twilio)");
  }
  if (!process.env.TWILIO_ACCOUNT_SID?.trim()) {
    missingOutbound.push("TWILIO_ACCOUNT_SID");
  }
  if (!process.env.TWILIO_AUTH_TOKEN?.trim()) {
    missingOutbound.push("TWILIO_AUTH_TOKEN");
  }
  if (!process.env.TWILIO_WHATSAPP_NUMBER?.trim()) {
    missingOutbound.push("TWILIO_WHATSAPP_NUMBER");
  } else if (!isE164Number(process.env.TWILIO_WHATSAPP_NUMBER)) {
    missingOutbound.push("TWILIO_WHATSAPP_NUMBER (must be a WhatsApp E.164 number)");
  }

  const webhookUrl = process.env.TWILIO_WEBHOOK_URL?.trim();
  const missingWebhook = [];
  if (provider !== "twilio") {
    missingWebhook.push("WHATSAPP_PROVIDER (must be twilio)");
  }
  if (!process.env.TWILIO_AUTH_TOKEN?.trim()) {
    missingWebhook.push("TWILIO_AUTH_TOKEN");
  }
  if (!webhookUrl || !isHttpsUrl(webhookUrl)) {
    missingWebhook.push("TWILIO_WEBHOOK_URL (must be an HTTPS URL)");
  }

  return {
    provider,
    outbound: {
      configured: missingOutbound.length === 0,
      missing: missingOutbound,
    },
    webhook: {
      configured: missingWebhook.length === 0,
      signatureVerificationEnabled: missingWebhook.length === 0,
      missing: missingWebhook,
    },
  };
};

const formatWhatsAppAddress = (address, fieldName) => {
  const number = String(address || "").trim().replace(/^whatsapp:/i, "");
  if (!isE164Number(number)) {
    throw new AppError(
      `${fieldName} must be a valid E.164 phone number`,
      400,
      "VALIDATION_ERROR"
    );
  }
  return `whatsapp:${number}`;
};

const sanitizeTwilioMessage = (message) => ({
  sid: message.sid,
  id: message.sid,
  status: message.status,
  from: message.from,
  to: message.to,
  body: message.body,
  errorCode: message.errorCode,
});

const sendTwilioMessage = async ({ to, text }, clientFactory) => {
  const client = clientFactory(
    process.env.TWILIO_ACCOUNT_SID.trim(),
    process.env.TWILIO_AUTH_TOKEN.trim(),
    { timeout: Number(process.env.WHATSAPP_TIMEOUT_MS) || 10000 }
  );
  const options = {
    from: formatWhatsAppAddress(process.env.TWILIO_WHATSAPP_NUMBER, "TWILIO_WHATSAPP_NUMBER"),
    to: formatWhatsAppAddress(to, "Recipient"),
    body: text,
  };
  if (isHttpsUrl(process.env.TWILIO_WEBHOOK_URL || "")) {
    options.statusCallback = process.env.TWILIO_WEBHOOK_URL.trim();
  }
  const message = await client.messages.create(options);
  return { data: sanitizeTwilioMessage(message) };
};

const sendWhatsAppMessage = async (
  { to, text },
  { twilioClientFactory = twilio } = {}
) => {
  const configuration = getWhatsAppConfiguration();
  if (!configuration.outbound.configured) {
    throw new AppError(
      `Twilio WhatsApp is not configured. Set ${configuration.outbound.missing.join(", ")}.`,
      503,
      "INTEGRATION_NOT_CONFIGURED",
      { provider: "twilio", missing: configuration.outbound.missing }
    );
  }
  if (typeof text !== "string" || !text.trim()) {
    throw new AppError("Message text is required", 400, "VALIDATION_ERROR");
  }
  formatWhatsAppAddress(to, "Recipient");

  try {
    return await sendTwilioMessage(
      { to, text },
      twilioClientFactory
    );
  } catch (error) {
    if (error instanceof AppError) throw error;

    const details = {};
    if (error.code) details.providerCode = error.code;
    const upstreamStatus = error.response?.status || error.statusCode || error.status;
    if (upstreamStatus) details.upstreamStatus = upstreamStatus;
    throw new AppError(
      "Twilio could not accept the WhatsApp message",
      502,
      "WHATSAPP_PROVIDER_ERROR",
      Object.keys(details).length ? { provider: "twilio", ...details } : { provider: "twilio" }
    );
  }
};

const validateTwilioWebhook = (signature, url, params) =>
  Boolean(
    process.env.TWILIO_AUTH_TOKEN &&
      signature &&
      isHttpsUrl(url) &&
      twilio.validateRequest(process.env.TWILIO_AUTH_TOKEN.trim(), signature, url, params)
  );

const normalizeTwilioStatus = (status) => {
  const normalized = String(status || "").trim().toLowerCase();
  const statuses = new Set([
    "accepted",
    "queued",
    "sending",
    "sent",
    "delivered",
    "read",
    "failed",
    "undelivered",
    "canceled",
  ]);
  return statuses.has(normalized) ? normalized : "unknown";
};

module.exports = {
  getWhatsAppConfiguration,
  isValidWhatsAppNumber: isE164Number,
  normalizeWhatsAppNumber,
  normalizeTwilioStatus,
  sendWhatsAppMessage,
  validateTwilioWebhook,
};
