const express = require("express");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");
const crypto = require("node:crypto");
const { rateLimit } = require("express-rate-limit");
const User = require("../models/User");
const Company = require("../models/Company");
const { AppError } = require("../middleware/errorHandler");
const { requireAuth } = require("../middleware/auth");
const emailService = require("../services/emailService");

const router = express.Router();

const authLimiter = rateLimit({
  windowMs: Number(process.env.AUTH_RATE_LIMIT_WINDOW_MS) || 15 * 60 * 1000,
  limit: Number(process.env.AUTH_RATE_LIMIT_MAX) || 10,
  standardHeaders: "draft-7",
  legacyHeaders: false,
});

router.use(["/login", "/register", "/forgot-password", "/reset-password"], authLimiter);

const hashToken = (token) =>
  crypto.createHash("sha256").update(String(token)).digest("hex");

const validEmail = (value) =>
  typeof value === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

const signToken = (user) =>
  jwt.sign(
    {
      sub: String(user._id),
      role: user.role,
      companyId: user.companyId ? String(user.companyId) : null,
      sessionVersion: Number(user.sessionVersion || 0),
    },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || "8h" }
  );

router.post("/register", async (req, res) => {
  if (!process.env.JWT_SECRET) {
    throw new AppError("JWT_SECRET is required", 503, "INTEGRATION_NOT_CONFIGURED");
  }
  const { name, email, password, companyName } = req.body || {};
  if (!name || !validEmail(email) || !password || password.length < 8) {
    throw new AppError(
      "Name, company name, email, and a password of at least 8 characters are required",
      400,
      "VALIDATION_ERROR"
    );
  }

  const normalizedEmail = String(email).trim().toLowerCase();
  if (await User.findOne({ email: normalizedEmail })) {
    throw new AppError("An account with this email already exists", 409, "DUPLICATE_RESOURCE");
  }
  const baseName = String(companyName || `${String(name).trim()} Personal Workspace`).trim();
  const baseSlug = baseName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80);
  if (!baseSlug) {
    throw new AppError("Company name is invalid", 400, "VALIDATION_ERROR");
  }
  let slug = baseSlug;
  let suffix = 1;
  while (await Company.findOne({ slug })) {
    slug = `${baseSlug}-${suffix++}`;
  }
  const company = await Company.create({
    name: baseName,
    slug,
  });
  const user = await User.create({
    name: String(name).trim(),
    email: normalizedEmail,
    passwordHash: await bcrypt.hash(password, 12),
    companyId: company._id,
    role: "company_admin",
  });

  const token = signToken(user);
  res.status(201).json({
    success: true,
    data: { token, user: { id: user._id, name: user.name, email: user.email, role: user.role, companyId: user.companyId } },
  });
});

router.post("/login", async (req, res) => {
  if (!process.env.JWT_SECRET) {
    throw new AppError("JWT_SECRET is required", 503, "INTEGRATION_NOT_CONFIGURED");
  }
  const { email, password } = req.body || {};
  if (!validEmail(email) || typeof password !== "string" || !password) {
    throw new AppError("Email and password are required", 400, "VALIDATION_ERROR");
  }
  const user = await User.findOne({ email: String(email).trim().toLowerCase() }).select("+passwordHash");
  if (!user || !(await user.verifyPassword(password))) {
    throw new AppError("Invalid email or password", 401, "UNAUTHORIZED");
  }
  if (user.active === false) {
    throw new AppError("This employee account is deactivated", 403, "FORBIDDEN");
  }
  const token = signToken(user);
  res.status(200).json({
    success: true,
    data: { token, user: { id: user._id, name: user.name, email: user.email, role: user.role, companyId: user.companyId } },
  });
});

router.post("/logout", requireAuth, async (req, res) => {
    await User.findByIdAndUpdate(req.user.id, {
      $inc: { sessionVersion: 1 },
    });
    res.clearCookie("access_token");
    res.status(200).json({ success: true, message: "Logged out successfully" });
  });

router.post("/forgot-password", async (req, res) => {
    const email = typeof req.body?.email === "string"
      ? req.body.email.trim().toLowerCase()
      : "";
    if (!validEmail(email)) {
      throw new AppError("A valid email is required", 400, "VALIDATION_ERROR");
    }

    const user = await User.findOne({ email }).select("+passwordResetHash");
    if (user) {
      const token = crypto.randomBytes(32).toString("hex");
      const ttl = Math.max(5, Number(process.env.PASSWORD_RESET_TTL_MINUTES) || 30);
      user.passwordResetHash = hashToken(token);
      user.passwordResetExpires = new Date(Date.now() + ttl * 60 * 1000);
      await user.save();

      const appUrl = (process.env.APP_URL || "").replace(/\/+$/, "");
      const resetUrl = appUrl
        ? `${appUrl}/?resetToken=${encodeURIComponent(token)}`
        : "";
      await emailService.sendEmail({
        to: email,
        subject: "Reset your Dealpulse password",
        text: resetUrl
          ? `Reset your password: ${resetUrl}`
          : "Your password reset request was created, but APP_URL is not configured.",
        html: resetUrl
          ? `<p>Reset your password:</p><p><a href="${resetUrl}">${resetUrl}</a></p>`
          : "<p>APP_URL is not configured.</p>",
      });
    }

    res.status(200).json({
      success: true,
      message: "If an account exists for that email, password reset instructions have been sent",
    });
  });

router.post("/reset-password", async (req, res) => {
    const token = typeof req.body?.token === "string" ? req.body.token.trim() : "";
    const password = typeof req.body?.password === "string" ? req.body.password : "";
    if (!token) throw new AppError("Reset token is required", 400, "VALIDATION_ERROR");
    if (password.length < 8) {
      throw new AppError("Password must be at least 8 characters", 400, "VALIDATION_ERROR");
    }

    const user = await User.findOne({
      passwordResetHash: hashToken(token),
      passwordResetExpires: { $gt: new Date() },
    }).select("+passwordResetHash +passwordResetExpires");
    if (!user) {
      throw new AppError("Reset token is invalid or expired", 400, "INVALID_RESET_TOKEN");
    }

    user.passwordHash = await bcrypt.hash(password, 12);
    user.passwordResetHash = null;
    user.passwordResetExpires = null;
    user.sessionVersion = Number(user.sessionVersion || 0) + 1;
    await user.save();

    res.status(200).json({
      success: true,
      message: "Password reset successfully",
    });
  });

router.get("/me", requireAuth, (req, res) => {
  res.status(200).json({ success: true, data: req.user });
});

router.put("/me", requireAuth, async (req, res) => {
  const allowed = ["name"];
  const unexpected = Object.keys(req.body || {}).filter((key) => !allowed.includes(key));
  if (unexpected.length) throw new AppError(`Unexpected fields: ${unexpected.join(", ")}`, 400, "VALIDATION_ERROR");
  if (!req.body?.name) throw new AppError("Name is required", 400, "VALIDATION_ERROR");
  const user = await User.findByIdAndUpdate(req.user.id, { name: req.body.name.trim() }, { returnDocument: "after", runValidators: true });
  res.status(200).json({ success: true, data: { id: user._id, name: user.name, email: user.email, role: user.role } });
});

module.exports = router;
