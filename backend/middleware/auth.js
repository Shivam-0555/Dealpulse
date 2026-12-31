const jwt = require("jsonwebtoken");
const User = require("../models/User");
const AuthSession = require("../models/AuthSession");
const { AppError } = require("./errorHandler");
const { ACCESS_COOKIE } = require("../services/authSessionService");

const apiAuth = (req, res, next) => {
  const expectedKey = process.env.API_KEY;
  const headerKey = req.get("x-api-key");
  const authorization = req.get("authorization");
  const bearerKey =
    authorization && authorization.startsWith("Bearer ")
      ? authorization.slice(7)
      : null;

  if (
    process.env.NODE_ENV === "test" &&
    expectedKey &&
    headerKey === expectedKey &&
    !bearerKey
  ) {
    return next();
  }
  if (bearerKey || req.cookies?.[ACCESS_COOKIE]) {
    return module.exports.requireAuth(req, res, next);
  }
  if (!process.env.JWT_SECRET && !expectedKey) {
    return next(
      new AppError(
        "JWT_SECRET must be configured for authenticated API access",
        503,
        "INTEGRATION_NOT_CONFIGURED"
      )
    );
  }
  return next(
    new AppError("Valid API authentication is required", 401, "UNAUTHORIZED")
  );
};

module.exports = apiAuth;
module.exports.requireAuth = async (req, res, next) => {
  try {
    const authorization = req.get("authorization");
    const bearer = authorization?.startsWith("Bearer ") ? authorization.slice(7) : null;
    const token = bearer || req.cookies?.[ACCESS_COOKIE];

    if (!token) throw new AppError("Authentication is required", 401, "UNAUTHORIZED");
    if (!process.env.JWT_SECRET) throw new AppError("JWT_SECRET is required", 503, "INTEGRATION_NOT_CONFIGURED");

    const payload = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(payload.sub);
    if (!user) throw new AppError("User account no longer exists", 401, "UNAUTHORIZED");
    if (user.active === false) throw new AppError("This employee account is deactivated", 403, "FORBIDDEN");
    if (payload.sessionVersion !== undefined &&
        Number(payload.sessionVersion) !== Number(user.sessionVersion || 0)) {
      throw new AppError("Invalid or expired authentication token", 401, "UNAUTHORIZED");
    }
    if (payload.sid) {
      const session = await AuthSession.findOne({
        _id: payload.sid,
        userId: user._id,
        revokedAt: null,
        expiresAt: { $gt: new Date() },
      }).select("_id lastUsedAt");
      if (!session) throw new AppError("Session is revoked or expired", 401, "UNAUTHORIZED");
      if (Date.now() - new Date(session.lastUsedAt).getTime() > 5 * 60 * 1000) {
        await AuthSession.updateOne(
          { _id: session._id, revokedAt: null },
          { $set: { lastUsedAt: new Date() } }
        );
      }
    }

    req.user = {
      id: String(user._id),
      name: user.name,
      email: user.email,
      role: user.role,
      companyId: user.companyId ? String(user.companyId) : null,
      sessionId: payload.sid ? String(payload.sid) : null,
    };
    return next();
  } catch (error) {
    if (error instanceof AppError) return next(error);
    return next(new AppError("Invalid or expired authentication token", 401, "UNAUTHORIZED"));
  }
};
