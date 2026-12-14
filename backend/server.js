
require("dotenv").config();

const app = require("./app");
const connectDB = require("./config/db");

const PORT = Number(process.env.PORT) || 5000;

let httpServer;

const startServer = async () => {
  await connectDB();

  httpServer = app.listen(PORT, () => {
    console.log(`SalesPilot AI running on port ${PORT}`);
  });
};

const shutdown = (signal) => {
  console.log(`${signal} received, shutting down`);
  if (httpServer) {
    httpServer.close(() => process.exit(0));
  } else {
    process.exit(0);
  }
};

process.once("SIGTERM", () => shutdown("SIGTERM"));
process.once("SIGINT", () => shutdown("SIGINT"));

startServer().catch((error) => {
  console.error("Server startup failed:", error.message);
  process.exit(1);
});
