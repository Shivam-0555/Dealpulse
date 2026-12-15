const express = require("express");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");
const User = require("../models/User");
const { AppError } = require("../middleware/errorHandler");
const { requireAuth } = require("../middleware/auth");

const router = express.Router();

const signToken = (user) =>
  jwt.sign(
    { sub: String(user._id), role: user.role },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || "8h" }
  );

router.post("/register", async (req, res) => {
  if (!process.env.JWT_SECRET) {
    throw new AppError("JWT_SECRET is required", 503, "INTEGRATION_NOT_CONFIGURED");
  }
  const { name, email, password } = req.body || {};
  if (!name || !email || !password || password.length < 8) {
    throw new AppError(
      "Name, email, and a password of at least 8 characters are required",
      400,
      "VALIDATION_ERROR"
    );
  }

  const normalizedEmail = String(email).trim().toLowerCase();
  if (await User.findOne({ email: normalizedEmail })) {
    throw new AppError("An account with this email already exists", 409, "DUPLICATE_RESOURCE");
  }
  const user = await User.create({
    name: String(name).trim(),
    email: normalizedEmail,
    passwordHash: await bcrypt.hash(password, 12),
  });

  const token = signToken(user);
  res.status(201).json({
    success: true,
    data: { token, user: { id: user._id, name: user.name, email: user.email, role: user.role } },
  });
});

router.post("/login", async (req, res) => {
  if (!process.env.JWT_SECRET) {
    throw new AppError("JWT_SECRET is required", 503, "INTEGRATION_NOT_CONFIGURED");
  }
  const { email, password } = req.body || {};
  if (!email || !password) {
    throw new AppError("Email and password are required", 400, "VALIDATION_ERROR");
  }
  const user = await User.findOne({ email: String(email).trim().toLowerCase() }).select("+passwordHash");
  if (!user || !(await user.verifyPassword(password))) {
    throw new AppError("Invalid email or password", 401, "UNAUTHORIZED");
  }
  const token = signToken(user);
  res.status(200).json({
    success: true,
    data: { token, user: { id: user._id, name: user.name, email: user.email, role: user.role } },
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
