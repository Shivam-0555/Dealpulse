const express = require("express");
const router = express.Router();
const Lead = require("../models/Lead");

router.get("/dashboard", async (req, res) => {
  const now = new Date();
  const thirtyDaysAgo = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 29)
  );

  const [
    total,
    recent,
    converted,
    qualified,
    byStatus,
    bySource,
    byQualification,
    scoreRanges,
    trends,
  ] = await Promise.all([
    Lead.countDocuments(),
    Lead.countDocuments({ createdAt: { $gte: thirtyDaysAgo } }),
    Lead.countDocuments({ status: "Converted" }),
    Lead.countDocuments({ qualification: { $in: ["Hot", "Warm"] } }),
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
  const trendsByDate = new Map(trends.map((item) => [item._id, item.count]));
  const dailyTrends = Array.from({ length: 30 }, (_, index) => {
    const date = new Date(thirtyDaysAgo);
    date.setUTCDate(date.getUTCDate() + index);
    const key = date.toISOString().slice(0, 10);
    return { _id: key, count: trendsByDate.get(key) || 0 };
  });

  res.status(200).json({
    success: true,
    data: {
      totalLeads: total,
      leadsLast30Days: recent,
      convertedLeads: converted,
      qualifiedLeads: qualified,
      conversionRate: total === 0 ? 0 : Number(((converted / total) * 100).toFixed(2)),
      byStatus,
      bySource,
      byQualification,
      scoreRanges,
      trends: dailyTrends,
    },
  });
});

module.exports = router;
