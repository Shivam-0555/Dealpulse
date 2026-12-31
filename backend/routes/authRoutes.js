const express = require("express");
const bcrypt = require("bcryptjs");
const crypto = require("node:crypto");
const { rateLimit } = require("express-rate-limit");
const User = require("../models/User");
const Company = require("../models/Company");
const AuthSession = require("../models/AuthSession");
const { AppError } = require("../middleware/errorHandler");
const { requireAuth } = require("../middleware/auth");
const emailService = require("../services/emailService");
const {
  CSRF_COOKIE,
  clearAuthCookies,
  createAuthSession,
  hashToken,
  REFRESH_COOKIE,
  setAuthCookies,
  signAccessToken,
} = require("../services/authSessionService");

const router = express.Router();

const authLimiter = rateLimit({
  windowMs: Number(process.env.AUTH_RATE_LIMIT_WINDOW_MS) || 15 * 60 * 1000,
  limit: Number(process.env.AUTH_RATE_LIMIT_MAX) || 10,
  standardHeaders: "draft-7",
  legacyHeaders: false,
});

router.use(
  ["/login", "/register", "/forgot-password", "/reset-password", "/refresh", "/migrate-session"],
  authLimiter
);

const validEmail = (value) =>
  typeof value === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
const validNewPassword = (value) =>
  typeof value === "string" &&
  value.length >= 8 &&
  Buffer.byteLength(value, "utf8") <= 72;

const userSummary = (user) => ({
  id: user._id,
  name: user.name,
  email: user.email,
  role: user.role,
  companyId: user.companyId,
});

const authResponse = (user, accessToken) => ({
  success: true,
  data: {
    user: userSummary(user),
    ...(process.env.NODE_ENV === "test" && process.env.AUTH_LEGACY_BEARER === "true"
      ? { token: accessToken }
      : {}),
  },
});

const refreshTtlDays = () => Math.max(1, Number(process.env.REFRESH_TOKEN_TTL_DAYS) || 30);

const revokeSession = async (sessionId) => {
  if (!sessionId) return;
  await AuthSession.updateOne(
    { _id: sessionId, revokedAt: null },
    { $set: { revokedAt: new Date() } }
  );
};

router.post("/register", async (req, res) => {
  if (!process.env.JWT_SECRET) {
    throw new AppError("JWT_SECRET is required", 503, "INTEGRATION_NOT_CONFIGURED");
  }
  const { name, email, password, companyName } = req.body || {};
  if (
    typeof name !== "string" ||
    !name.trim() ||
    name.trim().length > 160 ||
    !validEmail(email) ||
    !validNewPassword(password) ||
    (companyName !== undefined && (typeof companyName !== "string" || !companyName.trim()))
  ) {
    throw new AppError(
      "Name, company name, valid email, and a password of 8 or more characters and at most 72 UTF-8 bytes are required",
      400,
      "VALIDATION_ERROR"
    );
  }

  const normalizedEmail = String(email).trim().toLowerCase();
  if (await User.findOne({ email: normalizedEmail })) {
    throw new AppError("An account with this email already exists", 409, "DUPLICATE_RESOURCE");
  }
  const baseName = String(companyName || `${name.trim()} Personal Workspace`).trim();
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
    name: name.trim(),
    email: normalizedEmail,
    passwordHash: await bcrypt.hash(password, 12),
    companyId: company._id,
    role: "company_admin",
  });

  const { accessToken } = await createAuthSession(user, req, res);
  res.status(201).json(authResponse(user, accessToken));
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
  const { accessToken } = await createAuthSession(user, req, res);
  res.status(200).json(authResponse(user, accessToken));
});

router.post("/logout", requireAuth, async (req, res) => {
  if (req.user.sessionId) {
    await revokeSession(req.user.sessionId);
  } else {
    await User.findByIdAndUpdate(req.user.id, {
      $inc: { sessionVersion: 1 },
    });
  }
  clearAuthCookies(res);
  res.status(200).json({ success: true, message: "Logged out successfully" });
});

router.post("/refresh", async (req, res) => {
  const refreshToken = req.cookies?.[REFRESH_COOKIE];
  if (!refreshToken) {
    clearAuthCookies(res);
    throw new AppError("Refresh token is missing", 401, "UNAUTHORIZED");
  }
  const now = new Date();
  const tokenHash = hashToken(refreshToken);
  const session = await AuthSession.findOne({
    refreshTokenHash: tokenHash,
    revokedAt: null,
    expiresAt: { $gt: now },
  }).select("+refreshTokenHash +usedRefreshTokenHashes +csrfTokenHash");

  if (!session) {
    const reusedSession = await AuthSession.findOne({
      usedRefreshTokenHashes: tokenHash,
      revokedAt: null,
      expiresAt: { $gt: now },
    }).select("+csrfTokenHash");
    if (reusedSession) await revokeSession(reusedSession._id);
    clearAuthCookies(res);
    throw new AppError("Refresh token is invalid, expired, or already used", 401, "UNAUTHORIZED");
  }
  if (hashToken(req.cookies?.[CSRF_COOKIE] || "") !== session.csrfTokenHash) {
    throw new AppError("CSRF token is invalid or expired", 403, "CSRF_REJECTED");
  }

  const user = await User.findById(session.userId);
  if (
    !user ||
    user.active === false ||
    Number(user.sessionVersion || 0) !== Number(session.sessionVersion || 0)
  ) {
    await revokeSession(session._id);
    clearAuthCookies(res);
    throw new AppError("Session is no longer valid", 401, "UNAUTHORIZED");
  }

  const nextRefreshToken = crypto.randomBytes(48).toString("hex");
  const nextExpiresAt = new Date(Date.now() + refreshTtlDays() * 24 * 60 * 60 * 1000);
  const rotated = await AuthSession.findOneAndUpdate(
    {
      _id: session._id,
      refreshTokenHash: tokenHash,
      revokedAt: null,
      expiresAt: { $gt: now },
    },
    {
      $set: {
        refreshTokenHash: hashToken(nextRefreshToken),
        expiresAt: nextExpiresAt,
        lastUsedAt: now,
      },
      $addToSet: { usedRefreshTokenHashes: tokenHash },
    },
    { returnDocument: "after" }
  );
  if (!rotated) {
    const reusedSession = await AuthSession.findOne({
      usedRefreshTokenHashes: tokenHash,
      revokedAt: null,
    }).select("_id");
    if (reusedSession) await revokeSession(reusedSession._id);
    clearAuthCookies(res);
    throw new AppError("Refresh token was already used", 401, "UNAUTHORIZED");
  }

  const accessToken = signAccessToken(user, session._id);
  setAuthCookies(res, accessToken, nextRefreshToken, req.cookies[CSRF_COOKIE]);
  res.status(200).json(authResponse(user, accessToken));
});

router.get("/sessions", requireAuth, async (req, res) => {
  const sessions = await AuthSession.find({
    userId: req.user.id,
    revokedAt: null,
    expiresAt: { $gt: new Date() },
  })
    .select("_id createdAt updatedAt lastUsedAt userAgent")
    .sort({ lastUsedAt: -1 });
  res.status(200).json({
    success: true,
    data: sessions.map((session) => ({
      ...session.toObject(),
      current: String(session._id) === req.user.sessionId,
    })),
  });
});

router.delete("/sessions/:id", requireAuth, async (req, res) => {
  if (!/^[a-f\d]{24}$/i.test(req.params.id)) {
    throw new AppError("Session id is invalid", 400, "VALIDATION_ERROR");
  }
  const revoked = await AuthSession.findOneAndUpdate(
    { _id: req.params.id, userId: req.user.id, revokedAt: null },
    { $set: { revokedAt: new Date() } },
    { returnDocument: "after" }
  ).select("_id");
  if (!revoked) throw new AppError("Active session not found", 404, "SESSION_NOT_FOUND");
  if (req.user.sessionId === String(revoked._id)) clearAuthCookies(res);
  res.status(200).json({ success: true, message: "Session revoked" });
});

router.delete("/sessions", requireAuth, async (req, res) => {
  await Promise.all([
    AuthSession.updateMany(
      { userId: req.user.id, revokedAt: null },
      { $set: { revokedAt: new Date() } }
    ),
    User.updateOne({ _id: req.user.id }, { $inc: { sessionVersion: 1 } }),
  ]);
  clearAuthCookies(res);
  res.status(200).json({ success: true, message: "All sessions revoked" });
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
      message: "If an account exists, password reset instructions are emailed only when email delivery is configured",
    });
  });

router.post("/reset-password", async (req, res) => {
    const token = typeof req.body?.token === "string" ? req.body.token.trim() : "";
    const password = typeof req.body?.password === "string" ? req.body.password : "";
    if (!token) throw new AppError("Reset token is required", 400, "VALIDATION_ERROR");
    if (!validNewPassword(password)) {
      throw new AppError("Password must be 8 or more characters and at most 72 UTF-8 bytes", 400, "VALIDATION_ERROR");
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
    await AuthSession.updateMany(
      { userId: user._id, revokedAt: null },
      { $set: { revokedAt: new Date() } }
    );

    res.status(200).json({
      success: true,
      message: "Password reset successfully",
    });
  });

router.get("/me", requireAuth, (req, res) => {
  res.status(200).json({ success: true, data: req.user });
});

router.post("/migrate-session", requireAuth, async (req, res) => {
  if (req.user.sessionId) {
    throw new AppError("This authentication already uses a managed session", 409, "SESSION_ALREADY_MANAGED");
  }
  const user = await User.findById(req.user.id);
  if (!user || user.active === false) {
    throw new AppError("User account is no longer active", 401, "UNAUTHORIZED");
  }
  const { accessToken } = await createAuthSession(user, req, res);
  res.status(200).json(authResponse(user, accessToken));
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
