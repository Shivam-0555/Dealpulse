const express = require("express");
const Company = require("../models/Company");
const User = require("../models/User");
const Lead = require("../models/Lead");
const Customer = require("../models/Customer");
const Conversation = require("../models/Conversation");
const FollowUp = require("../models/FollowUp");
const { requireRole } = require("../middleware/rbac");

const router = express.Router();
router.use(requireRole("super_admin"));

router.get("/overview", async (req, res) => {
  const [companies, users, leads, customers, conversations, followUps] =
    await Promise.all([
      Company.find().select("_id name slug createdAt").sort({ createdAt: -1 }).limit(500),
      User.aggregate([{ $group: { _id: "$companyId", count: { $sum: 1 } } }]),
      Lead.aggregate([{ $group: { _id: "$companyId", count: { $sum: 1 } } }]),
      Customer.aggregate([{ $group: { _id: "$companyId", count: { $sum: 1 } } }]),
      Conversation.aggregate([{ $group: { _id: "$companyId", count: { $sum: 1 } } }]),
      FollowUp.aggregate([{ $group: { _id: "$companyId", count: { $sum: 1 } } }]),
    ]);

  const countByCompany = (rows) =>
    new Map(rows.map((row) => [String(row._id), row.count]));
  const userCounts = countByCompany(users);
  const leadCounts = countByCompany(leads);
  const customerCounts = countByCompany(customers);
  const conversationCounts = countByCompany(conversations);
  const followUpCounts = countByCompany(followUps);

  res.status(200).json({
    success: true,
    data: {
      totals: {
        companies: companies.length,
        users: users.reduce((sum, row) => sum + row.count, 0),
        leads: leads.reduce((sum, row) => sum + row.count, 0),
      },
      companies: companies.map((company) => ({
        ...company.toObject(),
        counts: {
          users: userCounts.get(String(company._id)) || 0,
          leads: leadCounts.get(String(company._id)) || 0,
          customers: customerCounts.get(String(company._id)) || 0,
          conversations: conversationCounts.get(String(company._id)) || 0,
          followUps: followUpCounts.get(String(company._id)) || 0,
        },
      })),
    },
  });
});

module.exports = router;
