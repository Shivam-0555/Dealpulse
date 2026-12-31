const bcrypt = require("bcryptjs");
const mongoose = require("mongoose");
const connectDB = require("../config/db");
const User = require("../models/User");

const isValidEmail = (email) =>
  typeof email === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

const createSuperAdmin = async ({ name, email, password }) => {
  if (typeof name !== "string" || !name.trim() || name.trim().length > 160) {
    throw new Error("SUPER_ADMIN_NAME must contain 1 to 160 characters");
  }
  const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
  if (!isValidEmail(normalizedEmail)) throw new Error("SUPER_ADMIN_EMAIL must be a valid email address");
  if (
    typeof password !== "string" ||
    password.length < 16 ||
    Buffer.byteLength(password, "utf8") > 72
  ) {
    throw new Error("SUPER_ADMIN_PASSWORD must be at least 16 characters and at most 72 UTF-8 bytes");
  }
  if (await User.exists({ email: normalizedEmail })) {
    throw new Error("A user with SUPER_ADMIN_EMAIL already exists; no account was changed");
  }
  return User.create({
    name: name.trim(),
    email: normalizedEmail,
    passwordHash: await bcrypt.hash(password, 12),
    role: "super_admin",
    companyId: null,
    managerId: null,
  });
};

const run = async (args = process.argv.slice(2)) => {
  if (args.length !== 1 || args[0] !== "--confirm") {
    throw new Error("Pass --confirm to create the initial platform administrator");
  }
  if (!process.env.MONGO_URI) throw new Error("Set MONGO_URI explicitly");
  await connectDB();
  const user = await createSuperAdmin({
    name: process.env.SUPER_ADMIN_NAME,
    email: process.env.SUPER_ADMIN_EMAIL,
    password: process.env.SUPER_ADMIN_PASSWORD,
  });
  process.stdout.write(
    `${JSON.stringify({ created: true, userId: String(user._id), email: user.email })}\n`
  );
};

if (require.main === module) {
  run()
    .catch((error) => {
      console.error("Super Admin bootstrap failed", { message: error.message });
      process.exitCode = 1;
    })
    .finally(async () => {
      if (mongoose.connection.readyState) await mongoose.disconnect();
    });
}

module.exports = { createSuperAdmin, run };
