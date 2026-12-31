const mongoose = require("mongoose");

const customerSchema = new mongoose.Schema(
  {
    companyId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Company",
      default: null,
      index: true,
    },
    name: { type: String, trim: true, default: "" },
    phone: { type: String, required: true, trim: true },
    lead: { type: mongoose.Schema.Types.ObjectId, ref: "Lead" },
    assignedTo: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null, index: true },
    providerCustomerId: { type: String, trim: true, default: "" },
  },
  { timestamps: true }
);

customerSchema.index({ lead: 1 });
customerSchema.index({ companyId: 1, phone: 1 }, { unique: true });
customerSchema.index(
  { companyId: 1, providerCustomerId: 1 },
  {
    unique: true,
    partialFilterExpression: { providerCustomerId: { $type: "string", $gt: "" } },
  }
);

module.exports =
  mongoose.models.Customer || mongoose.model("Customer", customerSchema);
