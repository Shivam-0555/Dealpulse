const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const connectDB = require("../config/db");
const Company = require("../models/Company");
const Lead = require("../models/Lead");
const User = require("../models/User");
const { applyMappings, inspectOwnership, parseArgs, validateMappings } = require("../scripts/tenantOwnershipAudit");

let connected = false;

test.before(async () => {
  if (!process.env.MONGO_URI) {
    throw new Error("MONGO_URI must explicitly point to a dedicated test database");
  }
  const databaseName = new URL(process.env.MONGO_URI).pathname.slice(1).split("/")[0];
  if (!/(?:^|[_-])(test|testing|integration)(?:$|[_-])/i.test(databaseName)) {
    throw new Error("Migration tests require a database name containing test or integration");
  }
  await connectDB();
  connected = true;
});

test.after(async () => {
  if (connected) await mongoose.disconnect();
});

test("ownership audit is dry-run by default and only applies explicit verified mappings", async () => {
  const company = await Company.create({
    name: "Migration Safety Test",
    slug: `migration-safety-${Date.now()}`,
  });
  const secondCompany = await Company.create({
    name: "Migration Conflict Test",
    slug: `migration-conflict-${Date.now()}`,
  });
  const assignedUser = await User.create({
    name: "Migration Assigned User",
    email: `migration-user-${Date.now()}@dealpulse-test.invalid`,
    passwordHash: "test-hash-not-used-for-auth",
    companyId: secondCompany._id,
    role: "sales_executive",
  });
  const mappedLead = await Lead.create({
    name: "Verified orphan",
    phone: "+15550003001",
    companyId: null,
  });
  const unknownLead = await Lead.create({
    name: "Unknown orphan",
    phone: "+15550003002",
    companyId: null,
  });
  const conflictLead = await Lead.create({
    name: "Conflicting reference orphan",
    phone: "+15550003003",
    companyId: null,
    assignedTo: assignedUser._id,
  });

  try {
    assert.equal(parseArgs([]).apply, false);
    assert.throws(() => parseArgs(["--apply"]), /requires --mapping/);
    const report = await inspectOwnership();
    assert.equal(report.mode, "dry-run");
    assert.equal(report.collections.Lead.recordIds.includes(String(mappedLead._id)), true);
    assert.equal(report.collections.Lead.recordIds.includes(String(unknownLead._id)), true);
    assert.equal(String((await Lead.findById(mappedLead._id)).companyId), "null");

    const mapping = [{
      model: "Lead",
      recordId: String(mappedLead._id),
      companyId: String(company._id),
      verifiedBy: "Integration test operator",
      evidence: "Explicit fixture mapping for the isolated migration test.",
    }];
    await assert.rejects(
      validateMappings([{
        ...mapping[0],
        recordId: String(conflictLead._id),
      }]),
      /Ownership conflict/
    );

    const applied = await applyMappings(mapping);
    assert.equal(applied.length, 1);
    assert.equal(String((await Lead.findById(mappedLead._id)).companyId), String(company._id));
    assert.equal((await Lead.findById(unknownLead._id)).companyId, null);
    assert.equal((await Lead.findById(conflictLead._id)).companyId, null);
  } finally {
    await Promise.all([
      Lead.deleteMany({ _id: { $in: [mappedLead._id, unknownLead._id, conflictLead._id] } }),
      User.deleteOne({ _id: assignedUser._id }),
      Company.deleteMany({ _id: { $in: [company._id, secondCompany._id] } }),
    ]);
  }
});
