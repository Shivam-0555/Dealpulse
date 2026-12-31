const express = require("express");
const router = express.Router();
const mongoose = require("mongoose");
const Lead = require("../models/Lead");
const FollowUp = require("../models/FollowUp");
const { AppError } = require("../middleware/errorHandler");
const { getVisibleLeadIds, visibleLeadFilter } = require("../middleware/tenantAccess");
const { normalizeRole } = require("../middleware/rbac");

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_ANALYTICS_RANGE_DAYS = 3660;

const parseUtcDate = (value, fieldName) => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new AppError(`${fieldName} must use YYYY-MM-DD format`, 400, "VALIDATION_ERROR");
  }

  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new AppError(`${fieldName} is not a valid calendar date`, 400, "VALIDATION_ERROR");
  }
  return date;
};

const parseDateRange = (query) => {
  const hasStartDate = query.startDate !== undefined;
  const hasEndDate = query.endDate !== undefined;
  if (!hasStartDate && !hasEndDate) return null;
  if (!hasStartDate || !hasEndDate) {
    throw new AppError(
      "Both startDate and endDate are required",
      400,
      "VALIDATION_ERROR"
    );
  }

  const start = parseUtcDate(query.startDate, "startDate");
  const endDate = parseUtcDate(query.endDate, "endDate");
  if (start > endDate) {
    throw new AppError("startDate must be on or before endDate", 400, "VALIDATION_ERROR");
  }

  const dayCount = Math.floor((endDate.getTime() - start.getTime()) / DAY_MS) + 1;
  if (dayCount > MAX_ANALYTICS_RANGE_DAYS) {
    throw new AppError(
      "Analytics date range cannot exceed 10 years",
      400,
      "VALIDATION_ERROR"
    );
  }

  return {
    start,
    endExclusive: new Date(endDate.getTime() + DAY_MS),
    dayCount,
    startDate: query.startDate,
    endDate: query.endDate,
  };
};

router.get("/dashboard", async (req, res) => {
  const now = new Date();
  const tenantMatch = await visibleLeadFilter(req);
  const visibleLeadIds = await getVisibleLeadIds(req);
  const aggregateTenantMatch = { ...tenantMatch };
  if (typeof aggregateTenantMatch.companyId === "string" &&
      mongoose.isValidObjectId(aggregateTenantMatch.companyId)) {
    aggregateTenantMatch.companyId = new mongoose.Types.ObjectId(aggregateTenantMatch.companyId);
  }
  if (Array.isArray(aggregateTenantMatch.assignedTo?.$in)) {
    aggregateTenantMatch.assignedTo = {
      ...aggregateTenantMatch.assignedTo,
      $in: aggregateTenantMatch.assignedTo.$in.map((userId) =>
        typeof userId === "string" && mongoose.isValidObjectId(userId)
          ? new mongoose.Types.ObjectId(userId)
          : userId
      ),
    };
  }
  const followUpScope = {
    ...(req.user?.companyId ? { companyId: req.user.companyId } : {}),
    ...(req.user?.companyId && normalizeRole(req.user.role) !== "company_admin"
      ? { lead: { $in: visibleLeadIds || [] } }
      : {}),
  };
  const todayStart = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  );
  const thirtyDaysAgo = new Date(todayStart);
  thirtyDaysAgo.setUTCDate(thirtyDaysAgo.getUTCDate() - 29);
  const tomorrow = new Date(todayStart.getTime() + DAY_MS);
  const dateRange = parseDateRange(req.query);
  const rangeMatch = dateRange
    ? { createdAt: { $gte: dateRange.start, $lt: dateRange.endExclusive } }
    : null;
  const scopedFilter = (filter = {}) => ({
    ...tenantMatch,
    ...(rangeMatch || {}),
    ...filter,
  });
  const scopedAggregate = (stages) =>
    Lead.aggregate([
      ...((Object.keys(aggregateTenantMatch).length || rangeMatch) ? [{ $match: { ...aggregateTenantMatch, ...(rangeMatch || {}) } }] : []),
      ...stages,
    ]);
  const trendStart = dateRange ? dateRange.start : thirtyDaysAgo;
  const trendEnd = dateRange ? dateRange.endExclusive : tomorrow;
  const trendDays = dateRange ? dateRange.dayCount : 30;

  const [
    total,
    recent,
    converted,
    qualified,
    upcomingFollowUps,
    overdueFollowUps,
    byStatus,
    bySource,
    byQualification,
    scoreRanges,
    trends,
  ] = await Promise.all([
    Lead.countDocuments(scopedFilter()),
    Lead.countDocuments({ ...tenantMatch, createdAt: { $gte: thirtyDaysAgo, $lt: tomorrow } }),
    Lead.countDocuments(scopedFilter({ status: "Converted" })),
    Lead.countDocuments(scopedFilter({ status: "Qualified" })),
    FollowUp.countDocuments({ ...followUpScope, status: "Pending", dueAt: { $gte: now } }),
    FollowUp.countDocuments({ ...followUpScope, status: "Pending", dueAt: { $lt: now } }),
    scopedAggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]),
    scopedAggregate([{ $group: { _id: "$source", count: { $sum: 1 } } }]),
    scopedAggregate([
      { $group: { _id: "$qualification", count: { $sum: 1 } } },
    ]),
    scopedAggregate([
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
      { $match: { ...aggregateTenantMatch, createdAt: { $gte: trendStart, $lt: trendEnd } } },
      {
        $group: {
          _id: {
            $dateToString: {
              format: "%Y-%m-%d",
              date: "$createdAt",
              timezone: "UTC",
            },
          },
          count: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
    ]),
  ]);
  const trendsByDate = new Map(trends.map((item) => [item._id, item.count]));
  const dailyTrends = Array.from({ length: trendDays }, (_, index) => {
    const date = new Date(trendStart);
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
      upcomingFollowUps,
      overdueFollowUps,
      conversionRate: total === 0 ? 0 : Number(((converted / total) * 100).toFixed(2)),
      byStatus,
      bySource,
      byQualification,
      scoreRanges,
      trends: dailyTrends,
      dateRange: dateRange
        ? { startDate: dateRange.startDate, endDate: dateRange.endDate }
        : null,
    },
  });
});

module.exports = router;
