const mongoose = require("mongoose");

const followUpSchema = new mongoose.Schema(
  {
    companyId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Company",
      default: null,
      index: true,
    },
    lead: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Lead",
      required: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 160,
    },
    notes: {
      type: String,
      default: "",
      trim: true,
      maxlength: 2000,
    },
    dueAt: {
      type: Date,
      required: true,
    },
    status: {
      type: String,
      enum: ["Pending", "Completed"],
      default: "Pending",
    },
    completedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

followUpSchema.index({ status: 1, dueAt: 1 });
followUpSchema.index({ lead: 1, status: 1, dueAt: 1 });
followUpSchema.index({ status: 1, completedAt: -1 });
followUpSchema.index({ companyId: 1, status: 1, dueAt: 1 });

module.exports =
  mongoose.models.FollowUp || mongoose.model("FollowUp", followUpSchema);
