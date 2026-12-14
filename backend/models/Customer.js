const mongoose = require("mongoose");

const customerSchema = new mongoose.Schema(
  {
    name: { type: String, trim: true, default: "" },
    phone: { type: String, required: true, trim: true, unique: true },
    lead: { type: mongoose.Schema.Types.ObjectId, ref: "Lead" },
    providerCustomerId: { type: String, trim: true, default: "" },
  },
  { timestamps: true }
);

customerSchema.index({ lead: 1 });

module.exports =
  mongoose.models.Customer || mongoose.model("Customer", customerSchema);
