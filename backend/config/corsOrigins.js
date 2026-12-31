const parseCorsOrigins = (value) =>
  (value || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => {
      let url;
      try {
        url = new URL(item);
      } catch {
        throw new Error("CORS_ORIGINS must contain valid origin URLs");
      }
      if (
        !["http:", "https:"].includes(url.protocol) ||
        url.username ||
        url.password ||
        url.pathname !== "/" ||
        url.search ||
        url.hash
      ) {
        throw new Error("CORS_ORIGINS entries must be HTTP(S) origins without paths");
      }
      return url.origin;
    });

module.exports = { parseCorsOrigins };
