
const express = require("express");
const router = express.Router();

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
router.post("/", createLead);

// Get all leads
router.get("/", getAllLeads);

// Get single lead
router.get("/:id", getLeadById);

// Update lead
router.put("/:id", updateLead);

// Delete lead
router.delete("/:id", deleteLead);

router.post("/:id/qualify", qualifyLead);

router.post("/:id/score", scoreLead);
router.get("/:id/intelligence", getLeadIntelligence);

module.exports = router;
