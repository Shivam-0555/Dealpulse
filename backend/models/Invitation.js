const mongoose = require("mongoose");
const crypto = require("node:crypto");

const invitationSchema = new mongoose.Schema(
  {
    companyId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Company",
      required: true,
      index: true,
    },
    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      match: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
    },
    role: {
      type: String,
      enum: ["admin", "manager", "agent", "company_admin", "sales_manager", "sales_executive"],
      default: "agent",
    },
    tokenHash: { type: String, required: true, select: false },
    status: {
      type: String,
      enum: ["pending", "accepted", "revoked", "expired"],
      default: "pending",
      index: true,
    },
    invitedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    managerId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    expiresAt: { type: Date, required: true, index: true },
    acceptedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

invitationSchema.index({ companyId: 1, email: 1, status: 1 });

invitationSchema.statics.hashToken = (token) =>
  crypto.createHash("sha256").update(String(token)).digest("hex");

module.exports =
  mongoose.models.Invitation || mongoose.model("Invitation", invitationSchema);
