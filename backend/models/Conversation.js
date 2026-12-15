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
    customer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Customer",
      required: true,
    },
    channel: { type: String, default: "whatsapp", trim: true },
    provider: { type: String, default: "generic", trim: true },
    providerConversationId: { type: String, trim: true, default: "" },
    status: {
      type: String,
      enum: ["active", "closed", "pending"],
      default: "active",
    },
    messages: { type: [messageSchema], default: [] },
  },
  { timestamps: true }
);

conversationSchema.index({ customer: 1, updatedAt: -1 });

module.exports =
  mongoose.models.Conversation ||
  mongoose.model("Conversation", conversationSchema);
