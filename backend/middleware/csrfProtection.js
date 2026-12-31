const crypto = require("node:crypto");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const AuthSession = require("../models/AuthSession");
const { AppError } = require("./errorHandler");
const {
  ACCESS_COOKIE,
  CSRF_COOKIE,
  REFRESH_COOKIE,
  hashToken,
} = require("../services/authSessionService");
const { parseCorsOrigins } = require("../config/corsOrigins");

const safeMethods = new Set(["GET", "HEAD", "OPTIONS"]);

const constantTimeEqual = (left, right) => {
  const leftBuffer = Buffer.from(String(left || ""));
  const rightBuffer = Buffer.from(String(right || ""));
  return leftBuffer.length === rightBuffer.length &&
    crypto.timingSafeEqual(leftBuffer, rightBuffer);
};

const isAllowedOrigin = (req) => {
  const origin = req.get("origin");
  if (!origin) return process.env.NODE_ENV !== "production";
  const configured = parseCorsOrigins(process.env.CORS_ORIGINS);
  if (configured.length) return configured.includes(origin);
  if (process.env.NODE_ENV === "production") return false;
  return origin === `${req.protocol}://${req.get("host")}`;
};

const findCookieSession = async (req) => {
  const candidates = [];
  const accessToken = req.cookies?.[ACCESS_COOKIE];
  if (accessToken && process.env.JWT_SECRET) {
    try {
      const payload = jwt.verify(accessToken, process.env.JWT_SECRET, {
        ignoreExpiration: true,
      });
      if (mongoose.isValidObjectId(payload.sid)) {
        candidates.push({ _id: payload.sid });
      }
    } catch {
      return null;
    }
  }
  const refreshToken = req.cookies?.[REFRESH_COOKIE];
  if (refreshToken) {
    const tokenHash = hashToken(refreshToken);
    candidates.push({ refreshTokenHash: tokenHash });
    candidates.push({ usedRefreshTokenHashes: tokenHash });
  }
  if (!candidates.length) return null;
  return AuthSession.findOne({
    $or: candidates,
    revokedAt: null,
    expiresAt: { $gt: new Date() },
  }).select("+csrfTokenHash");
};

const csrfProtection = async (req, res, next) => {
  if (safeMethods.has(req.method)) return next();
  if (!req.cookies?.[ACCESS_COOKIE] && !req.cookies?.[REFRESH_COOKIE]) return next();

  try {
    if (!isAllowedOrigin(req)) {
      throw new AppError("Request origin is not allowed", 403, "CSRF_REJECTED");
    }
    const cookieToken = req.cookies?.[CSRF_COOKIE];
    const headerToken = req.get("x-csrf-token");
    if (!cookieToken || !headerToken || !constantTimeEqual(cookieToken, headerToken)) {
      throw new AppError("A valid CSRF token is required", 403, "CSRF_REJECTED");
    }
    const session = await findCookieSession(req);
    const requestPath = req.originalUrl.split("?")[0];
    const unauthenticatedTransition = new Set([
      "/api/auth/login",
      "/api/auth/register",
      "/api/auth/company-register",
      "/api/auth/forgot-password",
      "/api/auth/reset-password",
      "/api/auth/refresh",
      "/api/team/invitations/accept",
    ]).has(requestPath);
    if (!session && unauthenticatedTransition) return next();
    if (!session || !constantTimeEqual(hashToken(cookieToken), session.csrfTokenHash)) {
      throw new AppError("CSRF token is invalid or expired", 403, "CSRF_REJECTED");
    }
    return next();
  } catch (error) {
    return next(error);
  }
};

module.exports = csrfProtection;
