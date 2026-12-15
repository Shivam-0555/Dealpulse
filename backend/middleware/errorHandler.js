const mongoose = require("mongoose");

class AppError extends Error {
  constructor(message, statusCode = 500, code = "INTERNAL_ERROR", details) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

const notFoundHandler = (req, res) => {
  res.status(404).json({
    success: false,
    code: "NOT_FOUND",
    message: `Route ${req.method} ${req.originalUrl} not found`,
  });
};

const errorHandler = (error, req, res, next) => {
  if (res.headersSent) {
    return next(error);
  }

  let statusCode = error.statusCode || 500;
  let code = error.code || "INTERNAL_ERROR";
  let message = error.message || "Internal server error";
  let details = error.details;

  if (error instanceof mongoose.Error.ValidationError) {
    statusCode = 400;
    code = "VALIDATION_ERROR";
    message = "Invalid data";
    details = Object.values(error.errors).map((item) => ({
      field: item.path,
      message: item.message,
    }));
  } else if (error instanceof mongoose.Error.CastError) {
    statusCode = 400;
    code = "INVALID_ID";
    message = "Invalid resource identifier";
  } else if (error.code === 11000) {
    statusCode = 409;
    code = "DUPLICATE_RESOURCE";
    message = "A resource with the same unique value already exists";
  } else if (error.response) {
    statusCode = error.response.status || 502;
    code = "UPSTREAM_ERROR";
    message = "External service request failed";
    details = {
      upstreamStatus: error.response.status,
    };
  }

  if (process.env.NODE_ENV !== "test") {
    console.error("Request failed", {
      name: error.name,
      code,
      statusCode,
    });
  }

  if (statusCode >= 500 && !(error instanceof AppError) && !error.response) {
    message = "Internal server error";
    details = undefined;
  }

  res.status(statusCode).json({
    success: false,
    code,
    message,
    ...(details ? { details } : {}),
  });
};

module.exports = {
  AppError,
  notFoundHandler,
  errorHandler,
};
