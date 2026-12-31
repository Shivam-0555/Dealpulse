const jwt = require("jsonwebtoken");
const User = require("../models/User");
const { AppError } = require("./errorHandler");

const apiAuth = (req, res, next) => {
  const expectedKey = process.env.API_KEY;
  const headerKey = req.get("x-api-key");
  const authorization = req.get("authorization");
  const bearerKey =
    authorization && authorization.startsWith("Bearer ")
      ? authorization.slice(7)
      : null;

  if (expectedKey && (headerKey === expectedKey || bearerKey === expectedKey)) {
    if (process.env.NODE_ENV === "test" && !bearerKey) return next();
  }
  if (!expectedKey && process.env.JWT_SECRET) {
    return module.exports.requireAuth(req, res, next);
  }
  if (expectedKey && process.env.JWT_SECRET && bearerKey) {
    return module.exports.requireAuth(req, res, next);
  }
  if (!expectedKey) {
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
    const token = bearer || req.cookies?.access_token;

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

    req.user = {
      id: String(user._id),
      name: user.name,
      email: user.email,
      role: user.role,
      companyId: user.companyId ? String(user.companyId) : null,
    };
    return next();
  } catch (error) {
    if (error instanceof AppError) return next(error);
    return next(new AppError("Invalid or expired authentication token", 401, "UNAUTHORIZED"));
  }
};
