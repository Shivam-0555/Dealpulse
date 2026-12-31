const mongoose = require("mongoose");

const telegramUpdateSchema = new mongoose.Schema(
  {
    integrationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "TelegramIntegration",
      required: true,
    },
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true },
    updateId: { type: Number, required: true },
    status: { type: String, enum: ["processing", "completed"], default: "processing" },
    expiresAt: { type: Date, required: true, index: { expires: 0 } },
  },
  { timestamps: true }
);

telegramUpdateSchema.index({ integrationId: 1, updateId: 1 }, { unique: true });

module.exports =
  mongoose.models.TelegramUpdate || mongoose.model("TelegramUpdate", telegramUpdateSchema);
