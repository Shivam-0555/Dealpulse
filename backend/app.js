
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const { rateLimit } = require("express-rate-limit");

const app = express();

const allowedOrigins = process.env.CORS_ORIGINS
  ? process.env.CORS_ORIGINS.split(",").map((origin) => origin.trim())
  : true;

app.use(helmet());
app.use(
  cors({
    origin: allowedOrigins,
    credentials: true,
  })
);
app.use(express.json({ limit: process.env.REQUEST_BODY_LIMIT || "1mb" }));
app.use(express.urlencoded({ extended: true, limit: "1mb" }));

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
const kippsRoutes = require("./routes/kippsRoutes");
const whatsappRoutes = require("./routes/whatsappRoutes");
const apiAuth = require("./middleware/auth");
const { notFoundHandler, errorHandler } = require("./middleware/errorHandler");

app.get("/", (req, res) => {
  res.status(200).json({
    success: true,
    message: "SalesPilot AI Backend is running!",
  });
});

app.get("/api/health", (req, res) => {
  res.status(200).json({
    success: true,
    message: "SalesPilot AI API is healthy",
    database: require("mongoose").connection.readyState === 1 ? "connected" : "disconnected",
  });
});

app.use("/api/leads", apiAuth, leadRoutes);
app.use("/api/analytics", apiAuth, analyticsRoutes);
app.use("/api/kipps", apiAuth, kippsRoutes);
app.use("/api/whatsapp", whatsappRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
