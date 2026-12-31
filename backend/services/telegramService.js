const crypto = require("node:crypto");
const { AppError } = require("../middleware/errorHandler");

const getEncryptionKey = () => {
  const value = process.env.TELEGRAM_ENCRYPTION_KEY || "";
  if (!/^[a-f\d]{64}$/i.test(value)) {
    throw new AppError(
      "Telegram integration encryption is not configured",
      503,
      "INTEGRATION_NOT_CONFIGURED",
      { missing: ["TELEGRAM_ENCRYPTION_KEY (64 hexadecimal characters)"] }
    );
  }
  return Buffer.from(value, "hex");
};

const encryptBotToken = (botToken) => {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", getEncryptionKey(), iv);
  const ciphertext = Buffer.concat([
    cipher.update(String(botToken), "utf8"),
    cipher.final(),
  ]);
  return {
    botTokenCiphertext: ciphertext.toString("hex"),
    botTokenIv: iv.toString("hex"),
    botTokenTag: cipher.getAuthTag().toString("hex"),
  };
};

const decryptBotToken = (integration) => {
  try {
    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      getEncryptionKey(),
      Buffer.from(integration.botTokenIv, "hex")
    );
    decipher.setAuthTag(Buffer.from(integration.botTokenTag, "hex"));
    return Buffer.concat([
      decipher.update(Buffer.from(integration.botTokenCiphertext, "hex")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    throw new AppError(
      "Telegram integration credentials could not be decrypted",
      503,
      "INTEGRATION_NOT_CONFIGURED"
    );
  }
};

const telegramRequest = async (botToken, method, payload = {}) => {
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    Math.max(1000, Number(process.env.TELEGRAM_TIMEOUT_MS) || 10000)
  );
  try {
    const response = await fetch(`https://api.telegram.org/bot${botToken}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    let result;
    try {
      result = await response.json();
    } catch {
      throw new AppError("Telegram returned an invalid response", 502, "TELEGRAM_PROVIDER_ERROR");
    }
    if (!response.ok || result?.ok !== true) {
      throw new AppError(
        "Telegram could not complete the requested operation",
        502,
        "TELEGRAM_PROVIDER_ERROR",
        { provider: "telegram", upstreamStatus: response.status }
      );
    }
    return result.result;
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError("Telegram could not be reached", 502, "TELEGRAM_PROVIDER_ERROR", {
      provider: "telegram",
    });
  } finally {
    clearTimeout(timeout);
  }
};

const validateWebhookBaseUrl = () => {
  let url;
  try {
    url = new URL(process.env.TELEGRAM_WEBHOOK_BASE_URL || "");
  } catch {
    throw new AppError(
      "TELEGRAM_WEBHOOK_BASE_URL must be an HTTPS URL",
      503,
      "INTEGRATION_NOT_CONFIGURED",
      { missing: ["TELEGRAM_WEBHOOK_BASE_URL"] }
    );
  }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
    throw new AppError("TELEGRAM_WEBHOOK_BASE_URL must be a clean HTTPS URL", 503, "INTEGRATION_NOT_CONFIGURED");
  }
  return url.toString().replace(/\/+$/, "");
};

module.exports = {
  decryptBotToken,
  encryptBotToken,
  getMe: (botToken) => telegramRequest(botToken, "getMe"),
  sendMessage: (botToken, chatId, text) =>
    telegramRequest(botToken, "sendMessage", { chat_id: chatId, text }),
  setWebhook: (botToken, integrationId, secretToken) => {
    const baseUrl = validateWebhookBaseUrl();
    return telegramRequest(botToken, "setWebhook", {
      url: `${baseUrl}/api/telegram/webhook/${integrationId}`,
      secret_token: secretToken,
      allowed_updates: ["message", "edited_message"],
    });
  },
  deleteWebhook: (botToken) =>
    telegramRequest(botToken, "deleteWebhook", { drop_pending_updates: false }),
  validateWebhookBaseUrl,
};
