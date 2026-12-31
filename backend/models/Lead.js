
const mongoose = require("mongoose");

const aiInsightsSchema = new mongoose.Schema(
  {
    strengths: { type: [String], default: [] },
    weaknesses: { type: [String], default: [] },
    buyingIntentIndicators: { type: [String], default: [] },
    riskFactors: { type: [String], default: [] },
    qualificationReasoning: { type: String, default: "" },
    recommendedActions: { type: [String], default: [] },
    suggestedFollowUpMessage: { type: String, default: "" },
    conversionStrategy: { type: String, default: "" },
    insightsProvider: {
      type: String,
      enum: ["rule-based", "openai", "ollama", "ollama+rule-based"],
      default: "rule-based",
    },
    requestedProvider: {
      type: String,
      enum: ["heuristic", "kipps", "openai", "ollama"],
      default: "heuristic",
    },
    fallback: { type: Boolean, default: false },
    fallbackReason: { type: String, default: "" },
    scoreBreakdown: {
      type: [{ factor: String, points: Number }],
      default: [],
    },
  },
  { _id: false }
);

const leadSchema = new mongoose.Schema(
  {
    companyId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Company",
      required: false,
      default: null,
      index: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },

    email: {
      type: String,
      trim: true,
      lowercase: true,
    },

    phone: {
      type: String,
      required: true,
      trim: true,
    },

    company: {
      type: String,
      trim: true,
    },

    source: {
      type: String,
      default: "Website",
    },

    status: {
      type: String,
      enum: ["New", "Contacted", "Qualified", "Converted", "Lost"],
      default: "New",
    },

    score: {
      type: Number,
      default: 0,
      min: 0,
      max: 100,
    },

    notes: {
      type: String,
      default: "",
    },
    assignedTo: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    qualification: {
      type: String,
      enum: ["Cold", "Warm", "Hot"],
      default: "Cold",
    },
    aiSummary: {
      type: String,
      default: "",
      trim: true,
    },
    aiReasons: {
      type: [String],
      default: [],
    },
    aiInsights: {
      type: aiInsightsSchema,
      default: undefined,
    },
    aiProvider: {
      type: String,
      enum: ["heuristic", "kipps", "openai", "ollama"],
      default: "heuristic",
    },
    lastScoredAt: {
      type: Date,
    },
  },
  {
    timestamps: true,
  }
);

leadSchema.index({ status: 1, createdAt: -1 });
leadSchema.index({ source: 1, createdAt: -1 });
leadSchema.index({ score: -1, createdAt: -1 });
leadSchema.index({ companyId: 1, createdAt: -1 });
leadSchema.index({ name: "text", email: "text", phone: "text", company: "text" });

module.exports =
  mongoose.models.Lead || mongoose.model("Lead", leadSchema);
