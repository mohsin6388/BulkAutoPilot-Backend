/**
 * Operator CLI (no payments yet): set an organization's plan.
 *   node src/scripts/setPlan.js <orgId|ownerEmail> <trial|starter|growth|enterprise> [expiresAtISO|none]
 * The same function is what a future Razorpay webhook handler would call.
 */
require("dotenv").config();
const mongoose = require("mongoose");
const connectDB = require("../config/db");
const { Organization, User } = require("../models");

(async () => {
  const [, , target, plan, expires] = process.argv;
  if (!target || !["trial", "starter", "growth", "enterprise"].includes(plan)) {
    console.error("Usage: node src/scripts/setPlan.js <orgId|ownerEmail> <trial|starter|growth|enterprise> [expiresAtISO|none]");
    process.exit(1);
  }
  await connectDB();
  let org = /^[a-f\d]{24}$/i.test(target) ? await Organization.findById(target) : null;
  if (!org) { const u = await User.findOne({ email: target.toLowerCase() }); if (u?.orgId) org = await Organization.findById(u.orgId); }
  if (!org) { console.error("Organization not found."); process.exit(1); }
  const set = { plan };
  if (expires && expires !== "none") { const d = new Date(expires); if (Number.isNaN(d.getTime())) { console.error("Invalid date."); process.exit(1); } set.planExpiresAt = d; }
  else if (plan !== "trial") set.planExpiresAt = null;
  await Organization.updateOne({ _id: org._id }, { $set: set });
  console.log(`Organization ${org._id} is now on the "${plan}" plan${set.planExpiresAt ? " until " + set.planExpiresAt.toISOString() : ""}.`);
  await mongoose.disconnect();
})().catch((e) => { console.error(e.message); process.exit(1); });
