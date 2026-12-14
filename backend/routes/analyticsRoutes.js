const express = require("express");
const router = express.Router();
const Lead = require("../models/Lead");

router.get("/dashboard", async (req, res) => {
  const now = new Date();
  const thirtyDaysAgo = new Date(now);
  thirtyDaysAgo.setUTCDate(now.getUTCDate() - 30);

  const [
    total,
    recent,
    byStatus,
    bySource,
    byQualification,
    scoreRanges,
    trends,
  ] = await Promise.all([
    Lead.countDocuments(),
    Lead.countDocuments({ createdAt: { $gte: thirtyDaysAgo } }),
    Lead.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]),
    Lead.aggregate([{ $group: { _id: "$source", count: { $sum: 1 } } }]),
    Lead.aggregate([
      { $group: { _id: "$qualification", count: { $sum: 1 } } },
    ]),
    Lead.aggregate([
      {
        $bucket: {
          boundaries: [0, 40, 70, 101],
          default: "Unscored",
          groupBy: "$score",
          output: { count: { $sum: 1 } },
        },
      },
    ]),
    Lead.aggregate([
      { $match: { createdAt: { $gte: thirtyDaysAgo } } },
      {
        $group: {
          _id: {
            $dateToString: { format: "%Y-%m-%d", date: "$createdAt" },
          },
          count: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
    ]),
  ]);

  res.status(200).json({
    success: true,
    data: {
      totalLeads: total,
      leadsLast30Days: recent,
      byStatus,
      bySource,
      byQualification,
      scoreRanges,
      trends,
    },
  });
});

module.exports = router;
