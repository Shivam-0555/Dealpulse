
const mongoose = require("mongoose");

const connectDB = async () => {
  const mongoUri = process.env.MONGO_URI;

  // Check MongoDB URI
  if (!mongoUri) {
    throw new Error("MONGO_URI is required in .env");
  }

  const trimmedUri = mongoUri.trim();

  // Validate MongoDB URI
  if (
    !trimmedUri.startsWith("mongodb://") &&
    !trimmedUri.startsWith("mongodb+srv://")
  ) {
    throw new Error("Invalid MongoDB connection URI");
  }

  try {
    console.log("Connecting to MongoDB...");

    await mongoose.connect(trimmedUri, {
      serverSelectionTimeoutMS:
        Number(process.env.MONGO_TIMEOUT_MS) || 10000,
    });

    console.log("MongoDB connected successfully!");

  } catch (error) {
    console.error("MongoDB connection failed:");
    console.error("Error name:", error.name);
    console.error("Error code:", error.code);
    console.error("Error message:", error.message);

    throw error;
  }
};

module.exports = connectDB;
