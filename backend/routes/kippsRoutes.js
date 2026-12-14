const express = require("express");
const router = express.Router();
const { testKippsConnection } = require("../services/kippsService");

router.get("/test", async (req, res) => {
  const result = await testKippsConnection();
  res.status(200).json({
    success: true,
    data: result,
  });
});

module.exports = router;
