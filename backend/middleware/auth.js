const { AppError } = require("./errorHandler");

const apiAuth = (req, res, next) => {
  const expectedKey = process.env.API_KEY;
  if (!expectedKey) {
    return next();
  }

  const headerKey = req.get("x-api-key");
  const authorization = req.get("authorization");
  const bearerKey =
    authorization && authorization.startsWith("Bearer ")
      ? authorization.slice(7)
      : null;

  if (headerKey !== expectedKey && bearerKey !== expectedKey) {
    return next(
      new AppError("Valid API authentication is required", 401, "UNAUTHORIZED")
    );
  }

  return next();
};

module.exports = apiAuth;
