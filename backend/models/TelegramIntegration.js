const mongoose = require("mongoose");

const telegramIntegrationSchema = new mongoose.Schema(
  {
    companyId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Company",
      required: true,
      index: true,
    },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    botTokenCiphertext: { type: String, required: true, select: false },
    botTokenIv: { type: String, required: true, select: false },
    botTokenTag: { type: String, required: true, select: false },
    webhookSecretHash: { type: String, required: true, select: false },
    botUsername: { type: String, default: "" },
    status: { type: String, enum: ["pending", "active", "failed"], default: "pending", index: true },
    lastError: { type: String, default: "" },
  },
  { timestamps: true }
);

telegramIntegrationSchema.index({ companyId: 1, createdAt: -1 });

module.exports =
  mongoose.models.TelegramIntegration ||
  mongoose.model("TelegramIntegration", telegramIntegrationSchema);
