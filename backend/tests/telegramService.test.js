const test = require("node:test");
const assert = require("node:assert/strict");
const telegramService = require("../services/telegramService");

process.env.TELEGRAM_ENCRYPTION_KEY = "ab".repeat(32);

test("Telegram bot tokens are encrypted and decrypted with the configured key", () => {
  const token = "123456789:synthetic-telegram-token-for-tests";
  const encrypted = telegramService.encryptBotToken(token);
  assert.notEqual(encrypted.botTokenCiphertext, token);
  assert.equal(telegramService.decryptBotToken(encrypted), token);
});

test("Telegram webhook configuration uses HTTPS and sends provider secret headers as payload", async () => {
  const originalFetch = global.fetch;
  const requests = [];
  global.fetch = async (url, options) => {
    requests.push({ url, options });
    return { ok: true, status: 200, json: async () => ({ ok: true, result: true }) };
  };
  process.env.TELEGRAM_WEBHOOK_BASE_URL = "https://headplus.example";
  try {
    await telegramService.setWebhook("123456789:synthetic-token", "integration-id", "secure-secret");
    const request = requests[0];
    assert.equal(request.url, "https://api.telegram.org/bot123456789:synthetic-token/setWebhook");
    assert.deepEqual(JSON.parse(request.options.body), {
      url: "https://headplus.example/api/telegram/webhook/integration-id",
      secret_token: "secure-secret",
      allowed_updates: ["message", "edited_message"],
    });
  } finally {
    global.fetch = originalFetch;
    delete process.env.TELEGRAM_WEBHOOK_BASE_URL;
  }
});

test("Telegram provider errors do not expose response bodies or bot credentials", async () => {
  const originalFetch = global.fetch;
  global.fetch = async () => ({
    ok: false,
    status: 401,
    json: async () => ({ ok: false, description: "token leaked by upstream" }),
  });
  try {
    await assert.rejects(
      telegramService.getMe("synthetic-secret-token"),
      (error) => {
        assert.equal(error.statusCode, 502);
        assert.equal(error.message.includes("synthetic-secret-token"), false);
        assert.equal(JSON.stringify(error.details).includes("token leaked"), false);
        return true;
      }
    );
  } finally {
    global.fetch = originalFetch;
  }
});
