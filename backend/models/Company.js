const mongoose = require("mongoose");

const companySchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 160 },
    slug: { type: String, required: true, trim: true, lowercase: true, unique: true },
  },
  { timestamps: true }
);

companySchema.index({ name: 1 });

module.exports =
  mongoose.models.Company || mongoose.model("Company", companySchema);
