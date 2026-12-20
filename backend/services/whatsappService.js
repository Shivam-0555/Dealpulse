const axios = require("axios");
const twilio = require("twilio");
const { AppError } = require("../middleware/errorHandler");

const getProvider = () =>
  String(process.env.WHATSAPP_PROVIDER || "generic").trim().toLowerCase();

const getWhatsAppConfiguration = () => {
  const provider = getProvider();
  const missingOutbound = [];
  if (provider === "twilio") {
    if (!process.env.TWILIO_ACCOUNT_SID) missingOutbound.push("TWILIO_ACCOUNT_SID");
    if (!process.env.TWILIO_AUTH_TOKEN) missingOutbound.push("TWILIO_AUTH_TOKEN");
    if (!process.env.TWILIO_WHATSAPP_NUMBER) missingOutbound.push("TWILIO_WHATSAPP_NUMBER");
  } else {
    if (!process.env.WHATSAPP_API_URL) missingOutbound.push("WHATSAPP_API_URL");
    if (!process.env.WHATSAPP_API_TOKEN) missingOutbound.push("WHATSAPP_API_TOKEN");
    if (!["meta", "generic"].includes(provider)) {
      missingOutbound.push("WHATSAPP_PROVIDER (must be twilio, meta, or generic)");
    }
  }

  const missingWebhook = provider === "twilio"
    ? [
        ...(!process.env.TWILIO_AUTH_TOKEN ? ["TWILIO_AUTH_TOKEN"] : []),
        ...(!process.env.TWILIO_WEBHOOK_URL ? ["TWILIO_WEBHOOK_URL"] : []),
      ]
    : !process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN
      ? ["WHATSAPP_WEBHOOK_VERIFY_TOKEN"]
      : [];

  return {
    provider,
    outbound: {
      configured: missingOutbound.length === 0,
      missing: missingOutbound,
    },
    webhook: {
      configured: missingWebhook.length === 0,
      signatureVerificationEnabled:
        provider === "twilio"
          ? Boolean(process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_WEBHOOK_URL)
          : Boolean(process.env.WHATSAPP_APP_SECRET),
      missing: missingWebhook,
    },
  };
};

const formatWhatsAppAddress = (address) => {
  const value = String(address).trim();
  return /^whatsapp:/i.test(value)
    ? `whatsapp:${value.slice("whatsapp:".length)}`
    : `whatsapp:${value}`;
};

const sanitizeTwilioMessage = (message) => ({
  sid: message.sid,
  id: message.sid,
  status: message.status,
  from: message.from,
  to: message.to,
  body: message.body,
  errorCode: message.errorCode,
  errorMessage: message.errorMessage,
});

const sendTwilioMessage = async ({ to, text }, clientFactory = twilio) => {
  const client = clientFactory(
    process.env.TWILIO_ACCOUNT_SID,
    process.env.TWILIO_AUTH_TOKEN,
    { timeout: Number(process.env.WHATSAPP_TIMEOUT_MS) || 10000 }
  );
  const options = {
    from: formatWhatsAppAddress(process.env.TWILIO_WHATSAPP_NUMBER),
    to: formatWhatsAppAddress(to),
    body: String(text),
  };
  if (process.env.TWILIO_WEBHOOK_URL) {
    options.statusCallback = process.env.TWILIO_WEBHOOK_URL;
  }
  const message = await client.messages.create(options);
  return { data: sanitizeTwilioMessage(message) };
};

const sendLegacyMessage = async ({ to, text }, provider) => {
  const requestBody = provider === "meta"
    ? {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: String(to).replace(/\D/g, ""),
        type: "text",
        text: { preview_url: false, body: String(text) },
      }
    : { to: String(to), text: String(text) };

  const response = await axios.post(process.env.WHATSAPP_API_URL, requestBody, {
    headers: {
      Authorization: `Bearer ${process.env.WHATSAPP_API_TOKEN}`,
      "Content-Type": "application/json",
    },
    timeout: Number(process.env.WHATSAPP_TIMEOUT_MS) || 10000,
  });
  return response;
};

const sendWhatsAppMessage = async ({ to, text }, { twilioClientFactory = twilio } = {}) => {
  const provider = getProvider();
  try {
    return provider === "twilio"
      ? await sendTwilioMessage({ to, text }, twilioClientFactory)
      : await sendLegacyMessage({ to, text }, provider);
  } catch (error) {
    const details = {};
    if (provider === "twilio" && error.code) details.providerCode = error.code;
    const upstreamStatus = error.response?.status || error.status;
    if (upstreamStatus) details.upstreamStatus = upstreamStatus;
    throw new AppError(
      "WhatsApp provider could not accept the message",
      502,
      "WHATSAPP_PROVIDER_ERROR",
      Object.keys(details).length ? { provider, ...details } : { provider }
    );
  }
};

const validateTwilioWebhook = (signature, url, params) =>
  Boolean(
    process.env.TWILIO_AUTH_TOKEN &&
      signature &&
      twilio.validateRequest(process.env.TWILIO_AUTH_TOKEN, signature, url, params)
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
  normalizeTwilioStatus,
  sendWhatsAppMessage,
  validateTwilioWebhook,
};
