
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const { rateLimit } = require("express-rate-limit");
const cookieParser = require("cookie-parser");
const csrfProtection = require("./middleware/csrfProtection");
const { parseCorsOrigins } = require("./config/corsOrigins");

const app = express();

app.set(
  "trust proxy",
  process.env.TRUST_PROXY
    ? Number(process.env.TRUST_PROXY)
    : process.env.NODE_ENV === "production"
      ? 1
      : false
);

const configuredOrigins = parseCorsOrigins(process.env.CORS_ORIGINS);
const allowedOrigins = configuredOrigins.length
  ? configuredOrigins
  : process.env.NODE_ENV === "production"
    ? []
    : true;

if (process.env.NODE_ENV === "production" && allowedOrigins.length === 0) {
  throw new Error("CORS_ORIGINS must contain the deployed frontend origin in production");
}
if (process.env.NODE_ENV === "production" && (process.env.JWT_SECRET || "").length < 32) {
  throw new Error("JWT_SECRET must be at least 32 characters in production");
}

app.use(helmet());
app.use(cookieParser());
app.use(
  cors({
    origin: allowedOrigins,
    credentials: true,
  })
);
if (process.env.VERCEL) {
  const connectDB = require("./config/db");
  app.use(async (req, res, next) => {
    try {
      await connectDB();
      return next();
    } catch (error) {
      console.error("Serverless request initialization failed", {
        name: error.name,
        code: error.code,
      });
      return res.status(503).json({
        success: false,
        code: "DATABASE_UNAVAILABLE",
        message: "Database is unavailable",
      });
    }
  });
}
app.use(
  express.json({
    limit: process.env.REQUEST_BODY_LIMIT || "1mb",
    verify: (req, res, buffer) => {
      req.rawBody = buffer;
    },
  })
);
app.use(express.urlencoded({ extended: true, limit: "1mb" }));
app.use("/api", csrfProtection);

if (process.env.RATE_LIMIT_ENABLED !== "false") {
  app.use(
    rateLimit({
      windowMs: Number(process.env.RATE_LIMIT_WINDOW_MS) || 15 * 60 * 1000,
      limit: Number(process.env.RATE_LIMIT_MAX) || 300,
      standardHeaders: "draft-7",
      legacyHeaders: false,
    })
  );
}

const leadRoutes = require("./routes/leadRoutes");
const analyticsRoutes = require("./routes/analyticsRoutes");
const followUpRoutes = require("./routes/followUpRoutes");
const kippsRoutes = require("./routes/kippsRoutes");
const whatsappRoutes = require("./routes/whatsappRoutes");
const authRoutes = require("./routes/authRoutes");
const customerRoutes = require("./routes/customerRoutes");
const teamRoutes = require("./routes/teamRoutes");
const platformRoutes = require("./routes/platformRoutes");
const directoryRoutes = require("./routes/directoryRoutes");
const telegramRoutes = require("./routes/telegramRoutes");
const apiAuth = require("./middleware/auth");
const { requireAuth } = require("./middleware/auth");
const { requireCompanyMembership } = require("./middleware/tenantAccess");
const { notFoundHandler, errorHandler } = require("./middleware/errorHandler");

app.get("/", (req, res) => {
  res.status(200).json({
    success: true,
    message: "Dealpulse Backend is running!",
  });
});

app.get("/api/health", (req, res) => {
  const databaseConnected = require("mongoose").connection.readyState === 1;
  res.status(databaseConnected ? 200 : 503).json({
    success: databaseConnected,
    message: databaseConnected ? "Dealpulse API is ready" : "Dealpulse database is unavailable",
    database: databaseConnected ? "connected" : "disconnected",
  });
});

app.use("/api/leads", apiAuth, requireCompanyMembership, leadRoutes);
app.use("/api/follow-ups", apiAuth, requireCompanyMembership, followUpRoutes);
app.use("/api/analytics", apiAuth, requireCompanyMembership, analyticsRoutes);
app.use("/api/kipps", apiAuth, requireCompanyMembership, kippsRoutes);
app.use("/api/whatsapp", whatsappRoutes);
app.use("/api/telegram", telegramRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/customers", requireAuth, requireCompanyMembership, customerRoutes);
app.use("/api/team", teamRoutes);
app.use("/api/platform", requireAuth, platformRoutes);
app.use("/api/directory", directoryRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
