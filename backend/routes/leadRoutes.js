
const express = require("express");
const router = express.Router();
const { requireRole } = require("../middleware/rbac");

const {
  createLead,
  getAllLeads,
  getLeadById,
  updateLead,
  deleteLead,
  scoreLead,
  qualifyLead,
  getLeadIntelligence,
} = require("../controllers/leadController");

// Create lead
router.post("/", requireRole("sales_executive", "sales_manager", "company_admin"), createLead);

// Get all leads
router.get("/", getAllLeads);

// Get single lead
router.get("/:id", getLeadById);

// Update lead
router.put("/:id", requireRole("sales_executive", "sales_manager", "company_admin"), updateLead);

// Delete lead
router.delete("/:id", requireRole("sales_manager", "company_admin"), deleteLead);

router.post("/:id/qualify", requireRole("sales_executive", "sales_manager", "company_admin"), qualifyLead);

router.post("/:id/score", requireRole("sales_executive", "sales_manager", "company_admin"), scoreLead);
router.get("/:id/intelligence", requireRole("sales_executive", "sales_manager", "company_admin"), getLeadIntelligence);

module.exports = router;
