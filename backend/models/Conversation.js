const mongoose = require("mongoose");

const messageSchema = new mongoose.Schema(
  {
    externalId: { type: String, trim: true, default: "" },
    direction: {
      type: String,
      enum: ["inbound", "outbound"],
      required: true,
    },
    text: { type: String, trim: true, default: "" },
    status: { type: String, trim: true, default: "received" },
    raw: { type: mongoose.Schema.Types.Mixed },
  },
  { timestamps: true }
);

const conversationSchema = new mongoose.Schema(
  {
    companyId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Company",
      default: null,
      index: true,
    },
    customer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Customer",
      required: true,
    },
    assignedTo: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
      index: true,
    },
    lead: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Lead",
      default: null,
    },
    subject: { type: String, trim: true, maxlength: 160, default: "" },
    channel: { type: String, default: "crm", trim: true },
    provider: { type: String, default: "manual", trim: true },
    providerConversationId: { type: String, trim: true, default: "" },
    providerIntegrationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "TelegramIntegration",
      default: null,
    },
    status: {
      type: String,
      enum: ["Open", "Pending", "Closed", "active", "closed", "pending"],
      default: "Open",
    },
    messages: { type: [messageSchema], default: [] },
  },
  { timestamps: true }
);

conversationSchema.index({ customer: 1, updatedAt: -1 });
conversationSchema.index({ lead: 1, updatedAt: -1 });
conversationSchema.index({ status: 1, updatedAt: -1 });
conversationSchema.index({ companyId: 1, updatedAt: -1 });
conversationSchema.index(
  { companyId: 1, providerIntegrationId: 1, providerConversationId: 1 },
  {
    unique: true,
    partialFilterExpression: { providerIntegrationId: { $type: "objectId" } },
  }
);

module.exports =
  mongoose.models.Conversation ||
  mongoose.model("Conversation", conversationSchema);
