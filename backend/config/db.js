const dns = require("node:dns");
const mongoose = require("mongoose");

dns.setServers([
  "1.1.1.1",
  "8.8.8.8"
]);
// const mongoose = require("mongoose");

let connectionPromise;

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
    throw new Error("Invalid MongoDB connection URI");
  }

  if (mongoose.connection.readyState === 1) {
    return mongoose;
  }
  if (mongoose.connection.readyState === 2 && connectionPromise) {
    return connectionPromise;
  }

  connectionPromise = mongoose
    .connect(trimmedUri, {
      serverSelectionTimeoutMS: Number(process.env.MONGO_TIMEOUT_MS) || 10000,
      maxPoolSize: Number(process.env.MONGO_MAX_POOL_SIZE) || 10,
    })
    .catch((error) => {
      connectionPromise = undefined;
      console.error("MongoDB connection failed", {
        name: error.name,
        code: error.code,
      });
      throw error;
    });

  return connectionPromise;
};

module.exports = connectDB;
