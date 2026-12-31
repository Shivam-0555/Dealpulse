const crypto = require("node:crypto");
const jwt = require("jsonwebtoken");
const AuthSession = require("../models/AuthSession");

const secureCookiePrefix = process.env.NODE_ENV === "production";
const ACCESS_COOKIE = secureCookiePrefix ? "__Host-access_token" : "access_token";
const REFRESH_COOKIE = secureCookiePrefix ? "__Host-refresh_token" : "refresh_token";
const CSRF_COOKIE = secureCookiePrefix ? "__Host-csrf_token" : "csrf_token";
const ACCESS_TTL = "15m";
const REFRESH_TTL_DAYS = Math.max(1, Number(process.env.REFRESH_TOKEN_TTL_DAYS) || 30);

const hashToken = (token) =>
  crypto.createHash("sha256").update(String(token)).digest("hex");

const cookieSecurityOptions = () => {
  const sameSite = String(process.env.COOKIE_SAME_SITE || "lax").toLowerCase();
  if (!["strict", "lax", "none"].includes(sameSite)) {
    throw new Error("COOKIE_SAME_SITE must be strict, lax, or none");
  }
  const secure = process.env.NODE_ENV === "production" || process.env.COOKIE_SECURE === "true";
  if (sameSite === "none" && !secure) {
    throw new Error("SameSite=None requires secure cookies");
  }
  return { httpOnly: true, secure, sameSite };
};

const setAuthCookies = (res, accessToken, refreshToken, csrfToken) => {
  const secureOptions = cookieSecurityOptions();
  res.cookie(ACCESS_COOKIE, accessToken, {
    ...secureOptions,
    path: "/",
    maxAge: 15 * 60 * 1000,
  });
  res.cookie(REFRESH_COOKIE, refreshToken, {
    ...secureOptions,
    path: "/",
    maxAge: REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000,
  });
  res.cookie(CSRF_COOKIE, csrfToken, {
    httpOnly: false,
    secure: secureOptions.secure,
    sameSite: secureOptions.sameSite,
    path: "/",
    maxAge: REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000,
  });
};

const clearAuthCookies = (res) => {
  const secureOptions = cookieSecurityOptions();
  res.clearCookie(ACCESS_COOKIE, { ...secureOptions, path: "/" });
  res.clearCookie(REFRESH_COOKIE, { ...secureOptions, path: "/" });
  res.clearCookie(CSRF_COOKIE, {
    httpOnly: false,
    secure: secureOptions.secure,
    sameSite: secureOptions.sameSite,
    path: "/",
  });
};

const signAccessToken = (user, sessionId) =>
  jwt.sign(
    {
      sub: String(user._id),
      role: user.role,
      companyId: user.companyId ? String(user.companyId) : null,
      sessionVersion: Number(user.sessionVersion || 0),
      sid: String(sessionId),
    },
    process.env.JWT_SECRET,
    { expiresIn: ACCESS_TTL }
  );

const createAuthSession = async (user, req, res) => {
  const refreshToken = crypto.randomBytes(48).toString("hex");
  const csrfToken = crypto.randomBytes(32).toString("hex");
  const session = await AuthSession.create({
    userId: user._id,
    companyId: user.companyId || null,
    familyId: crypto.randomUUID(),
    sessionVersion: Number(user.sessionVersion || 0),
    refreshTokenHash: hashToken(refreshToken),
    csrfTokenHash: hashToken(csrfToken),
    expiresAt: new Date(Date.now() + REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000),
    userAgent: String(req.get("user-agent") || "").slice(0, 512),
  });
  const accessToken = signAccessToken(user, session._id);
  setAuthCookies(res, accessToken, refreshToken, csrfToken);
  return { session, accessToken, refreshToken, csrfToken };
};

module.exports = {
  ACCESS_COOKIE,
  REFRESH_COOKIE,
  CSRF_COOKIE,
  clearAuthCookies,
  createAuthSession,
  hashToken,
  setAuthCookies,
  signAccessToken,
};
