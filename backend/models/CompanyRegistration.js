const mongoose = require("mongoose");

const companyRegistrationSchema = new mongoose.Schema(
  {
    ownerName: { type: String, required: true, trim: true, maxlength: 160 },
    ownerEmail: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      match: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
    },
    passwordHash: { type: String, required: true, select: false },
    companyName: { type: String, required: true, trim: true, maxlength: 160 },
    businessEmail: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      match: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
    },
    industry: { type: String, required: true, trim: true, maxlength: 100 },
    website: { type: String, trim: true, maxlength: 300, default: "" },
    phone: { type: String, trim: true, maxlength: 40, default: "" },
    country: { type: String, required: true, trim: true, maxlength: 100 },
    status: {
      type: String,
      enum: ["pending", "processing", "approved", "rejected"],
      default: "pending",
      index: true,
    },
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: "Company", default: null },
    ownerUserId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    reviewedAt: { type: Date, default: null },
    reviewNote: { type: String, trim: true, maxlength: 1000, default: "" },
  },
  { timestamps: true }
);

companyRegistrationSchema.index(
  { ownerEmail: 1 },
  { unique: true, partialFilterExpression: { status: { $in: ["pending", "processing"] } } }
);
companyRegistrationSchema.index(
  { businessEmail: 1 },
  { unique: true, partialFilterExpression: { status: { $in: ["pending", "processing"] } } }
);

module.exports =
  mongoose.models.CompanyRegistration ||
  mongoose.model("CompanyRegistration", companyRegistrationSchema);
