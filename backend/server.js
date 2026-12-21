
require("dotenv").config();

const app = require("./app");
const connectDB = require("./config/db");

const PORT = Number(process.env.PORT) || 5001;

let httpServer;

const startServer = async () => {
  try {
    console.log("Starting Dealpulse backend...");

    await connectDB();

    httpServer = app.listen(PORT, () => {
      console.log(`Dealpulse running on port ${PORT}`);
    });
  } catch (error) {
    console.error("Server startup failed", {
      name: error.name,
      code: error.code,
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
