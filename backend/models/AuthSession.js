const mongoose = require("mongoose");

const authSessionSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: "Company", default: null, index: true },
    familyId: { type: String, required: true, index: true },
    sessionVersion: { type: Number, required: true, default: 0 },
    refreshTokenHash: { type: String, required: true, select: false },
    usedRefreshTokenHashes: { type: [String], default: [], select: false },
    csrfTokenHash: { type: String, required: true, select: false },
    expiresAt: { type: Date, required: true, index: { expires: 0 } },
    revokedAt: { type: Date, default: null, index: true },
    userAgent: { type: String, default: "", maxlength: 512 },
    lastUsedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

authSessionSchema.index({ refreshTokenHash: 1 }, { unique: true });
authSessionSchema.index({ usedRefreshTokenHashes: 1 });

module.exports =
  mongoose.models.AuthSession || mongoose.model("AuthSession", authSessionSchema);
