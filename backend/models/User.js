const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      match: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
    },
    passwordHash: { type: String, required: true, select: false },
    role: {
      type: String,
      enum: ["super_admin", "admin", "manager", "agent", "company_admin", "sales_manager", "sales_executive", "normal_user"],
      default: "agent",
    },
    active: { type: Boolean, default: true, index: true },
    sessionVersion: { type: Number, default: 0 },
    passwordResetHash: { type: String, select: false, default: null },
    passwordResetExpires: { type: Date, select: false, default: null },
    companyId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Company",
      default: null,
      index: true,
    },
    managerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
      index: true,
    },
  },
  { timestamps: true }
);

userSchema.methods.verifyPassword = function verifyPassword(password) {
  return bcrypt.compare(password, this.passwordHash);
};

module.exports =
  mongoose.models.User || mongoose.model("User", userSchema);
