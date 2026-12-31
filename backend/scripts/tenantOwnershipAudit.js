const fs = require("node:fs/promises");
const path = require("node:path");
const mongoose = require("mongoose");
const connectDB = require("../config/db");
const Company = require("../models/Company");
const User = require("../models/User");
const Lead = require("../models/Lead");
const Customer = require("../models/Customer");
const Conversation = require("../models/Conversation");
const FollowUp = require("../models/FollowUp");
const Invitation = require("../models/Invitation");
const AuthSession = require("../models/AuthSession");
const TelegramIntegration = require("../models/TelegramIntegration");
const TelegramUpdate = require("../models/TelegramUpdate");

const ownershipModels = {
  User,
  Lead,
  Customer,
  Conversation,
  FollowUp,
  Invitation,
  AuthSession,
  TelegramIntegration,
  TelegramUpdate,
};

const references = {
  User: [{ field: "managerId", model: "User" }],
  Lead: [{ field: "assignedTo", model: "User" }],
  Customer: [{ field: "lead", model: "Lead" }, { field: "assignedTo", model: "User" }],
  Conversation: [
    { field: "customer", model: "Customer" },
    { field: "lead", model: "Lead" },
    { field: "assignedTo", model: "User" },
    { field: "providerIntegrationId", model: "TelegramIntegration" },
  ],
  FollowUp: [{ field: "lead", model: "Lead" }],
  Invitation: [
    { field: "invitedBy", model: "User" },
    { field: "managerId", model: "User" },
  ],
  AuthSession: [{ field: "userId", model: "User" }],
  TelegramIntegration: [{ field: "createdBy", model: "User" }],
  TelegramUpdate: [{ field: "integrationId", model: "TelegramIntegration" }],
};

const validObjectId = (value) => /^[a-f\d]{24}$/i.test(String(value || ""));

const inspectOwnership = async () => {
  const collections = {};
  for (const [modelName, model] of Object.entries(ownershipModels)) {
    const records = await model.collection
      .find({ $or: [{ companyId: null }, { companyId: { $exists: false } }] }, { projection: { _id: 1 } })
      .toArray();
    collections[modelName] = {
      count: records.length,
      recordIds: records.slice(0, 100).map((record) => String(record._id)),
      truncated: records.length > 100,
    };
  }
  return {
    database: mongoose.connection.name,
    inspectedAt: new Date().toISOString(),
    mode: "dry-run",
    collections,
  };
};

const validateMappings = async (mappings) => {
  if (!Array.isArray(mappings)) throw new Error("The mapping file must contain a JSON array");
  const seen = new Set();
  const requestedCompanyByRecord = new Map();
  for (const mapping of mappings) {
    const { model, recordId, companyId, verifiedBy, evidence } = mapping || {};
    if (!Object.prototype.hasOwnProperty.call(ownershipModels, model)) {
      throw new Error(`Unsupported ownership model: ${model}`);
    }
    if (!validObjectId(recordId) || !validObjectId(companyId)) {
      throw new Error(`Invalid recordId or companyId in ${model} mapping`);
    }
    if (typeof verifiedBy !== "string" || !verifiedBy.trim() || typeof evidence !== "string" || !evidence.trim()) {
      throw new Error(`Each ${model} mapping requires verifiedBy and evidence`);
    }
    mapping.recordId = recordId.toLowerCase();
    mapping.companyId = companyId.toLowerCase();
    const key = `${model}:${mapping.recordId}`;
    if (seen.has(key)) throw new Error(`Duplicate mapping for ${key}`);
    seen.add(key);
    requestedCompanyByRecord.set(key, companyId.toLowerCase());
  }

  const companyIds = [...new Set(mappings.map((mapping) => mapping.companyId.toLowerCase()))];
  const existingCompanies = await Company.find({ _id: { $in: companyIds } }).select("_id");
  const existingCompanyIds = new Set(existingCompanies.map((company) => String(company._id).toLowerCase()));
  for (const companyId of companyIds) {
    if (!existingCompanyIds.has(companyId)) throw new Error(`Mapped company does not exist: ${companyId}`);
  }

  for (const mapping of mappings) {
    const model = ownershipModels[mapping.model];
    const record = await model.collection.findOne({ _id: new mongoose.Types.ObjectId(mapping.recordId) });
    if (!record) throw new Error(`Mapped record does not exist: ${mapping.model}:${mapping.recordId}`);
    if (record.companyId && String(record.companyId).toLowerCase() !== mapping.companyId.toLowerCase()) {
      throw new Error(`Refusing to overwrite existing ownership for ${mapping.model}:${mapping.recordId}`);
    }
    for (const reference of references[mapping.model] || []) {
      const relatedId = record[reference.field];
      if (!relatedId) continue;
      const relatedMapping = requestedCompanyByRecord.get(`${reference.model}:${String(relatedId).toLowerCase()}`);
      const relatedRecord = await ownershipModels[reference.model].collection.findOne(
        { _id: relatedId },
        { projection: { companyId: 1 } }
      );
      if (!relatedRecord) throw new Error(`Missing ${reference.model} reference on ${mapping.model}:${mapping.recordId}`);
      const relatedCompanyId = relatedRecord.companyId
        ? String(relatedRecord.companyId).toLowerCase()
        : relatedMapping;
      if (relatedCompanyId && relatedCompanyId !== mapping.companyId.toLowerCase()) {
        throw new Error(`Ownership conflict between ${mapping.model}:${mapping.recordId} and its ${reference.field}`);
      }
    }
  }
  return mappings;
};

const applyMappings = async (mappings) => {
  await validateMappings(mappings);
  const results = [];
  for (const mapping of mappings) {
    const model = ownershipModels[mapping.model];
    const id = new mongoose.Types.ObjectId(mapping.recordId);
    const result = await model.collection.updateOne(
      { _id: id, $or: [{ companyId: null }, { companyId: { $exists: false } }] },
      {
        $set: {
          companyId: new mongoose.Types.ObjectId(mapping.companyId),
          updatedAt: new Date(),
        },
      }
    );
    if (result.matchedCount === 0) {
      const current = await model.collection.findOne({ _id: id }, { projection: { companyId: 1 } });
      if (!current || String(current.companyId).toLowerCase() !== mapping.companyId.toLowerCase()) {
        throw new Error(`Ownership update did not apply to ${mapping.model}:${mapping.recordId}`);
      }
    }
    results.push({
      model: mapping.model,
      recordId: mapping.recordId,
      companyId: mapping.companyId,
      verifiedBy: mapping.verifiedBy.trim(),
      evidence: mapping.evidence.trim(),
    });
  }
  for (const result of results) {
    const current = await ownershipModels[result.model].collection.findOne(
      { _id: new mongoose.Types.ObjectId(result.recordId) },
      { projection: { companyId: 1 } }
    );
    if (!current || String(current.companyId).toLowerCase() !== result.companyId.toLowerCase()) {
      throw new Error(`Post-migration verification failed for ${result.model}:${result.recordId}`);
    }
  }
  return results;
};

const parseArgs = (args) => {
  const options = { apply: false, mappingPath: null, approval: null, reportPath: null };
  for (const arg of args) {
    if (arg === "--apply") options.apply = true;
    else if (arg.startsWith("--mapping=")) options.mappingPath = arg.slice("--mapping=".length);
    else if (arg.startsWith("--approval=")) options.approval = arg.slice("--approval=".length);
    else if (arg.startsWith("--report=")) options.reportPath = arg.slice("--report=".length);
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (options.apply && (!options.mappingPath || !options.approval?.trim())) {
    throw new Error("--apply requires --mapping=<file> and --approval=<review or change reference>");
  }
  if (!options.apply && options.approval) {
    throw new Error("--approval is only valid with --apply");
  }
  return options;
};

const run = async (args = process.argv.slice(2)) => {
  const options = parseArgs(args);
  if (!process.env.MONGO_URI) throw new Error("Set MONGO_URI explicitly before running this audit");
  await connectDB();
  const before = await inspectOwnership();
  let report = before;
  let mappings = [];
  if (options.mappingPath) {
    const mappingPath = path.resolve(options.mappingPath);
    mappings = JSON.parse(await fs.readFile(mappingPath, "utf8"));
    await validateMappings(mappings);
    if (!options.apply) {
      const mappedCountByModel = new Map();
      for (const mapping of mappings) {
        mappedCountByModel.set(
          mapping.model,
          (mappedCountByModel.get(mapping.model) || 0) + 1
        );
      }
      report = {
        ...before,
        proposedMappings: mappings.map((mapping) => ({
          model: mapping.model,
          recordId: mapping.recordId,
          companyId: mapping.companyId,
          verifiedBy: mapping.verifiedBy.trim(),
          evidence: mapping.evidence.trim(),
        })),
        unmappedRecordCounts: Object.fromEntries(
          Object.entries(before.collections).map(([model, summary]) => [
            model,
            Math.max(0, summary.count - (mappedCountByModel.get(model) || 0)),
          ])
        ),
      };
    }
  }
  if (options.apply) {
    const applied = await applyMappings(mappings);
    report = {
      mode: "applied",
      approval: options.approval,
      before,
      after: await inspectOwnership(),
      migratedRecords: applied,
    };
  }
  const output = JSON.stringify(report, null, 2);
  if (options.reportPath) {
    await fs.writeFile(path.resolve(options.reportPath), `${output}\n`, { flag: "wx" });
  } else {
    process.stdout.write(`${output}\n`);
  }
  return report;
};

if (require.main === module) {
  run()
    .catch((error) => {
      console.error("Tenant ownership audit failed", { message: error.message });
      process.exitCode = 1;
    })
    .finally(async () => {
      if (mongoose.connection.readyState) await mongoose.disconnect();
    });
}

module.exports = { applyMappings, inspectOwnership, parseArgs, run, validateMappings };
