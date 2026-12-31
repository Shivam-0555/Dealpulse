const mongoose = require("mongoose");

const membershipRequestSchema = new mongoose.Schema(
  {
    companyId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Company",
      required: true,
      index: true,
    },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    status: {
      type: String,
      enum: ["pending", "processing", "approved", "rejected"],
      default: "pending",
      index: true,
    },
    assignedRole: {
      type: String,
      enum: ["sales_manager", "sales_executive"],
      default: null,
    },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    reviewedAt: { type: Date, default: null },
    reviewNote: { type: String, trim: true, maxlength: 1000, default: "" },
  },
  { timestamps: true }
);

membershipRequestSchema.index(
  { companyId: 1, userId: 1 },
  { unique: true, partialFilterExpression: { status: { $in: ["pending", "processing"] } } }
);
membershipRequestSchema.index({ userId: 1, createdAt: -1 });

module.exports =
  mongoose.models.MembershipRequest ||
  mongoose.model("MembershipRequest", membershipRequestSchema);
