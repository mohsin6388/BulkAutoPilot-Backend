const router = require("express").Router();
const mongoose = require("mongoose");
const { z } = require("zod");
const { authenticate } = require("../middlewares/auth");
const { requireAppOwner } = require("../middlewares/appOwner");
const { User, Organization, AuditLog } = require("../models");
const orgCache = require("../services/org/orgCache");
const ApiError = require("../utils/ApiError");
const logger = require("../utils/logger");

router.use(authenticate, requireAppOwner);

const emailSchema = z.string().trim().toLowerCase().email().max(160);
const bodySchema = z.object({ email: emailSchema, enabled: z.boolean() }).strict();
const parse = (schema, value) => {
  const r = schema.safeParse(value);
  if (!r.success) throw ApiError.badRequest("Enter a valid email address.");
  return r.data;
};
const find = async (email) => {
  const user = await User.findOne({ email });
  if (!user) throw ApiError.notFound("No registered user has this email.");
  return user;
};
const handle = (fn) => (req, res, next) => fn(req).then((data) => res.json({ success: true, data })).catch(next);

// The Organization is the source of truth: it is what billing checks read.
const findOrg = async (user) => {
  const org = user.orgId ? await Organization.findById(user.orgId).select("lifetimeFreeAccess").lean() : null;
  if (!org) throw ApiError.notFound("This user's workspace was not found.");
  return org;
};
const view = (u, enabled) => ({ email: u.email, name: u.name, role: u.role, lifetimeFreeAccess: enabled === true });

const transactionsUnsupported = (err) => err?.code === 20 && /transaction numbers|replica set/i.test(err.message);

/** Runs `write` in a transaction. On a standalone MongoDB it runs without one and calls `restore` if a step fails. */
async function atomically(write, restore) {
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(() => write(session));
  } catch (err) {
    if (!transactionsUnsupported(err)) throw err;
    try {
      await write(null);
    } catch (failure) {
      await restore().catch((e) => logger.error(`lifetime access rollback failed, check the records by hand: ${e.message}`));
      throw failure;
    }
  } finally {
    await session.endSession();
  }
}

router.get("/lifetime-access", handle(async (req) => {
  const user = await find(parse(emailSchema, req.query.email));
  const org = await findOrg(user);
  return view(user, org.lifetimeFreeAccess);
}));

router.put("/lifetime-access", handle(async (req) => {
  const { email, enabled } = parse(bodySchema, req.body);
  const user = await find(email);
  if (user.role !== "owner" || !user.orgId) throw ApiError.badRequest("This person is a team member. Enter the workspace owner's email instead.");
  const before = { org: (await findOrg(user)).lifetimeFreeAccess === true, user: user.lifetimeFreeAccess === true };
  const action = enabled ? "owner.lifetime_grant" : "owner.lifetime_revoke";

  const setBoth = async (orgValue, userValue, options) => {
    const o = await Organization.updateOne({ _id: user.orgId }, { $set: { lifetimeFreeAccess: orgValue } }, options);
    if (o.matchedCount !== 1) throw ApiError.notFound("This user's workspace was not found.");
    const u = await User.updateOne({ _id: user._id, orgId: user.orgId }, { $set: { lifetimeFreeAccess: userValue } }, options);
    if (u.matchedCount !== 1) throw ApiError.conflict("The user record changed. Please try again.");
  };

  try {
    await atomically(
      async (session) => {
        const options = session ? { session } : {};
        await setBoth(enabled, enabled, options);
        await AuditLog.create([{ orgId: user.orgId, userId: req.user._id, action, entity: "user", entityId: String(user._id), ip: req.ip }], options);
      },
      () => setBoth(before.org, before.user, {})
    );
  } finally {
    orgCache.invalidate(user.orgId);
  }
  logger.info(`${action} user=${user._id} by=${req.user._id}`);
  return view(user, enabled);
}));

module.exports = router;
