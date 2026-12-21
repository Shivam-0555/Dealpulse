require("dotenv").config();

const app = require("../app");
const connectDB = require("../config/db");

module.exports = async (req, res) => {
  try {
    await connectDB();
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

  return app(req, res);
};
