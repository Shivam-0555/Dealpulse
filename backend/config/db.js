
const mongoose = require("mongoose");

const connectDB = async () => {
  const mongoUri = process.env.MONGO_URI;

  if (!mongoUri) {
    throw new Error("MONGO_URI is required");
  }

  const trimmedUri = mongoUri.trim();
  if (
    !trimmedUri.startsWith("mongodb://") &&
    !trimmedUri.startsWith("mongodb+srv://")
  ) {
    throw new Error("MONGO_URI must be a valid mongodb:// or mongodb+srv:// URI");
  }

  await mongoose.connect(trimmedUri, {
    serverSelectionTimeoutMS: Number(process.env.MONGO_TIMEOUT_MS) || 10000,
  });

  console.log("MongoDB connected successfully");
};

module.exports = connectDB;
