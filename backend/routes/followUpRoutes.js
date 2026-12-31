const express = require("express");
const {
  getFollowUps,
  createFollowUp,
  updateFollowUp,
  deleteFollowUp,
} = require("../controllers/followUpController");
const { requireRole } = require("../middleware/rbac");

const router = express.Router();

router.get("/", getFollowUps);
router.post("/", requireRole("sales_executive", "sales_manager", "company_admin"), createFollowUp);
router.put("/:id", requireRole("sales_executive", "sales_manager", "company_admin"), updateFollowUp);
router.delete("/:id", requireRole("sales_manager", "company_admin"), deleteFollowUp);

module.exports = router;
