const { User, Organization } = require("../../models");
const env = require("../../config/env");
const ApiError = require("../../utils/ApiError");
const { oneTimeToken } = require("../../utils/tokens");
const { isDisposable } = require("../../utils/disposableEmails");
const { limitsFor } = require("../../config/plans");
const planService = require("../org/planService");
const mailer = require("../email/mailer");

const days = (d) => new Date(Date.now() + d * 86400000);
const ser = (u) => ({ id: String(u._id), email: u.email, name: u.name, role: u.role, isActive: u.isActive, status: u.inviteStatus === "invited" ? "invited" : u.isActive ? "active" : "deactivated", inviteExpires: u.inviteStatus === "invited" ? u.inviteExpires : undefined, lastLoginAt: u.lastLoginAt, createdAt: u.createdAt });

async function list(orgId) {
  const users = await User.find({ orgId }).sort({ role: 1, createdAt: 1 });
  return { items: users.map(ser) };
}

async function invite(org, inviter, { email, name }) {
  planService.assertWritable(org);
  if (isDisposable(email)) throw ApiError.badRequest("Disposable email addresses are not allowed.");
  const existing = await User.findOne({ email });
  if (existing && String(existing.orgId) !== String(org._id)) throw ApiError.conflict("This email already belongs to another account.", null, "EMAIL_EXISTS");
  if (existing && existing.inviteStatus !== "invited") throw ApiError.conflict("This person is already in your team.", null, "ALREADY_MEMBER");

  const t = oneTimeToken();
  let user = existing;
  if (!existing) {
    const limit = limitsFor(org).users;
    const r = await planService.reserve(org._id, "counters.teamMembers", 1, limit); // seat reserved atomically
    if (!r) throw planService.limitError(org, "users", limit);
    try {
      user = await User.create({ orgId: org._id, email, name: name || "", role: "member", emailVerified: false, isActive: true, inviteStatus: "invited", inviteHash: t.hash, inviteExpires: days(env.inviteExpiresDays), invitedBy: inviter._id });
    } catch (err) {
      await planService.release(org._id, "counters.teamMembers", 1);
      if (err?.code === 11000) throw ApiError.conflict("This email already belongs to an account.", null, "EMAIL_EXISTS");
      throw err;
    }
  } else {
    await User.updateOne({ _id: existing._id }, { $set: { inviteHash: t.hash, inviteExpires: days(env.inviteExpiresDays), ...(name ? { name } : {}) } });
  }
  const mail = await mailer.sendInviteEmail(email, inviter.name, org.name, t.raw);
  return { member: ser(await User.findById(user._id)), emailSent: !!mail.sent, ...(env.isProd ? {} : { devInviteToken: t.raw }) };
}

async function resend(org, inviter, id) {
  const u = await User.findOne({ _id: id, orgId: org._id, inviteStatus: "invited" });
  if (!u) throw ApiError.notFound("Pending invitation not found.");
  const t = oneTimeToken();
  await User.updateOne({ _id: u._id }, { $set: { inviteHash: t.hash, inviteExpires: days(env.inviteExpiresDays) } });
  const mail = await mailer.sendInviteEmail(u.email, inviter.name, org.name, t.raw);
  return { emailSent: !!mail.sent, ...(env.isProd ? {} : { devInviteToken: t.raw }) };
}

async function deactivate(org, actor, id) {
  const u = await User.findOne({ _id: id, orgId: org._id });
  if (!u) throw ApiError.notFound("Team member not found.");
  if (u.role === "owner") throw ApiError.badRequest("The workspace owner cannot be deactivated.");
  if (String(u._id) === String(actor._id)) throw ApiError.badRequest("You cannot deactivate yourself.");
  if (!u.isActive) return ser(u);
  await User.updateOne({ _id: u._id }, { $set: { isActive: false, refreshTokenHash: null, prevRefreshTokenHash: null }, $inc: { tokenVersion: 1 }, $unset: { inviteHash: 1 } });
  await planService.release(org._id, "counters.teamMembers", 1); // seat freed
  return ser(await User.findById(u._id));
}

async function reactivate(org, id) {
  planService.assertWritable(org);
  const u = await User.findOne({ _id: id, orgId: org._id });
  if (!u) throw ApiError.notFound("Team member not found.");
  if (u.isActive) return ser(u);
  const limit = limitsFor(org).users;
  const r = await planService.reserve(org._id, "counters.teamMembers", 1, limit);
  if (!r) throw planService.limitError(org, "users", limit);
  await User.updateOne({ _id: u._id }, { $set: { isActive: true } });
  return ser(await User.findById(u._id));
}

module.exports = { list, invite, resend, deactivate, reactivate, ser, Organization };
