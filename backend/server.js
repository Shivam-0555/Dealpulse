
const dns = require("dns");

// Configure DNS resolver before MongoDB connection
dns.setServers(["8.8.8.8", "1.1.1.1"]);

require("dotenv").config();

const app = require("./app");
const connectDB = require("./config/db");

const PORT = Number(process.env.PORT) || 5000;

let httpServer;

const startServer = async () => {
  try {
    console.log("Starting SalesPilot AI backend...");

    await connectDB();

    httpServer = app.listen(PORT, () => {
      console.log(`SalesPilot AI running on port ${PORT}`);
    });
  } catch (error) {
    console.error("Server startup failed", {
      name: error.name,
      code: error.code,
      message: error.message,
    });

    process.exit(1);
  }
};

const shutdown = async (signal) => {
  console.log(`${signal} received, shutting down`);

  if (httpServer) {
    await new Promise((resolve) => httpServer.close(resolve));
  }

  await require("mongoose").disconnect();

  process.exit(0);
};

process.once("SIGTERM", () => shutdown("SIGTERM"));
process.once("SIGINT", () => shutdown("SIGINT"));

startServer();
