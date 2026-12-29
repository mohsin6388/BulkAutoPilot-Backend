const bcrypt = require("bcryptjs");
const env = require("../../config/env");
const { User, Organization } = require("../../models");
const ApiError = require("../../utils/ApiError");
const logger = require("../../utils/logger");
const loginLimiter = require("../../utils/loginLimiter");
const { normalizePhone } = require("../../utils/phone");
const { isDisposable } = require("../../utils/disposableEmails");
const { maskEmail } = require("../../utils/mask");
const { sha256, oneTimeToken, randomToken, signAccess, signRefresh, verifyRefresh } = require("../../utils/tokens");
const mailer = require("../email/mailer");
const orgService = require("../org/orgService");
const orgCache = require("../org/orgCache");
const planService = require("../org/planService");
const { limitsFor } = require("../../config/plans");

const BCRYPT_ROUNDS = 12;
const DUMMY_HASH = bcrypt.hashSync("dummy-password-for-timing", 10);
const VERIFY_RESEND_COOLDOWN_MS = 60 * 1000;
const REFRESH_GRACE_MS = 30 * 1000;

const hashPassword = (p) => bcrypt.hash(p, BCRYPT_ROUNDS);
const hoursFromNow = (h) => new Date(Date.now() + h * 3600 * 1000);

// ───────────────────────── signup + verification ─────────────────────────
async function signup({ name, email, phone, password, companyName, country, timezone }) {
  if (!env.signupEnabled) throw ApiError.forbidden("Sign-ups are currently closed.", "SIGNUP_DISABLED");
  if (isDisposable(email)) throw ApiError.badRequest("Disposable email addresses are not allowed. Please use your work or personal email.");
  const normalizedPhone = normalizePhone(phone, country);
  if (!normalizedPhone) throw ApiError.badRequest("Enter a valid phone number (with country code if it is not from your country).");

  const existing = await User.findOne({ email }).select("+emailVerificationHash");
  if (existing && existing.emailVerified) throw ApiError.conflict("An account with this email already exists. Please sign in.", null, "EMAIL_EXISTS");
  const phoneTaken = await User.findOne({ phone: normalizedPhone, emailVerified: true }).select("_id").lean();
  if (phoneTaken) throw ApiError.conflict("This phone number is already registered.", null, "PHONE_EXISTS");
  if (existing?.verificationLastSentAt && Date.now() - existing.verificationLastSentAt.getTime() < VERIFY_RESEND_COOLDOWN_MS) {
    throw ApiError.tooMany("A verification email was just sent. Please wait a minute before trying again.");
  }

  const tokenPair = oneTimeToken();
  const fields = {
    email,
    name,
    phone: normalizedPhone,
    passwordHash: await hashPassword(password),
    role: "owner",
    isActive: true,
    emailVerified: false,
    orgId: null,
    pendingSignup: { companyName, country, timezone: timezone || undefined, createdAt: new Date() },
    pendingExpiresAt: hoursFromNow(Math.max(72, env.emailVerificationExpiresHours)),
    emailVerificationHash: tokenPair.hash,
    emailVerificationExpires: hoursFromNow(env.emailVerificationExpiresHours),
    verificationLastSentAt: new Date(),
  };

  let user;
  try {
    if (existing) {
      // a previous unverified attempt: replace it (latest details win)
      user = await User.findOneAndUpdate({ _id: existing._id, emailVerified: false }, { $set: fields }, { new: true });
      if (!user) throw ApiError.conflict("An account with this email already exists. Please sign in.", null, "EMAIL_EXISTS");
    } else {
      user = await User.create(fields);
    }
  } catch (err) {
    if (err?.code === 11000) throw ApiError.conflict("An account with this email or phone already exists.", null, "DUPLICATE");
    throw err;
  }

  const mail = await mailer.sendVerificationEmail(email, name, tokenPair.raw);
  if (!mail.sent && !mail.skipped) {
    // the user can request another e-mail with /auth/resend-verification
    logger.warn("[auth] verification mail failed", { email: maskEmail(email) });
  }
  return {
    email,
    emailSent: !!mail.sent,
    message: "Check your inbox to verify your email and activate your workspace.",
    // only outside production, so local development works without Brevo
    ...(env.isProd ? {} : { devVerificationToken: tokenPair.raw }),
  };
}

async function resendVerification(email) {
  const user = await User.findOne({ email, emailVerified: false }).select("+emailVerificationHash");
  const generic = { message: "If this email is waiting for verification, a new link has been sent." };
  if (!user) return generic;
  if (user.verificationLastSentAt && Date.now() - user.verificationLastSentAt.getTime() < VERIFY_RESEND_COOLDOWN_MS) return generic;
  const t = oneTimeToken();
  await User.updateOne(
    { _id: user._id, emailVerified: false },
    { $set: { emailVerificationHash: t.hash, emailVerificationExpires: hoursFromNow(env.emailVerificationExpiresHours), verificationLastSentAt: new Date(), pendingExpiresAt: hoursFromNow(Math.max(72, env.emailVerificationExpiresHours)) } }
  );
  await mailer.sendVerificationEmail(user.email, user.name, t.raw);
  return env.isProd ? generic : { ...generic, devVerificationToken: t.raw };
}

/** Atomically consumes the one-time token, then creates the organization. Rolls back on failure so the user can retry. */
async function verifyEmail(rawToken) {
  const hash = sha256(rawToken);
  let user;
  try {
    user = await User.findOneAndUpdate(
      { emailVerificationHash: hash, emailVerificationExpires: { $gt: new Date() }, emailVerified: false },
      { $set: { emailVerified: true, emailVerificationExpires: null, pendingExpiresAt: null }, $unset: { emailVerificationHash: 1 } },
      { new: false }
    ).select("+emailVerificationHash");
  } catch (err) {
    if (err?.code === 11000) throw ApiError.conflict("This phone number is already registered with another account.", null, "PHONE_EXISTS");
    throw err;
  }
  if (!user) throw ApiError.badRequest("This verification link is invalid or has expired. Please request a new one.", null, "TOKEN_INVALID");

  let org;
  try {
    org = await orgService.provisionOrganization(user);
    await User.updateOne({ _id: user._id }, { $set: { orgId: org._id, role: "owner" }, $unset: { pendingSignup: 1 } });
  } catch (err) {
    logger.error("[auth] workspace provisioning failed; rolling back verification", { error: err.message });
    if (org) await orgService.rollbackOrganization(org._id);
    // restore the one-time token so the same link can be tried again
    await User.updateOne(
      { _id: user._id },
      { $set: { emailVerified: false, emailVerificationHash: hash, emailVerificationExpires: user.emailVerificationExpires, pendingExpiresAt: hoursFromNow(72) } }
    ).catch(() => {});
    throw ApiError.badRequest("We could not set up your workspace. Please click the link again.", null, "PROVISION_FAILED");
  }
  const fresh = await User.findById(user._id);
  return { user: fresh, org: org.toObject() };
}

// ───────────────────────── sessions ─────────────────────────
async function issueSession(user, { ip } = {}) {
  const jti = randomToken(12);
  const refresh = signRefresh(user, jti);
  await User.updateOne(
    { _id: user._id },
    { $set: { refreshTokenHash: sha256(refresh), prevRefreshTokenHash: null, prevRefreshRotatedAt: null, lastLoginAt: new Date(), lastLoginIp: ip || null } }
  );
  return { accessToken: signAccess(user), refreshToken: refresh };
}

async function login({ email, password, ip }) {
  const wait = loginLimiter.isLocked(email, ip);
  if (wait) throw ApiError.tooMany(`Too many failed attempts. Try again in ${Math.ceil(wait / 60)} minute(s).`);
  const user = await User.findOne({ email }).select("+passwordHash");
  const ok = await bcrypt.compare(password, user?.passwordHash || DUMMY_HASH); // always compare: no timing leak
  if (!user || !user.passwordHash || !ok) {
    loginLimiter.fail(email, ip);
    throw ApiError.unauthorized("Incorrect email or password.");
  }
  if (!user.emailVerified) throw ApiError.forbidden("Please verify your email first. Check your inbox or request a new link.", "EMAIL_NOT_VERIFIED");
  if (!user.isActive) throw ApiError.forbidden("This account has been deactivated. Contact your workspace owner.", "ACCOUNT_DISABLED");
  if (!user.orgId) throw ApiError.forbidden("No workspace is attached to this account.");
  loginLimiter.clear(email, ip);
  const tokens = await issueSession(user, { ip });
  return { ...tokens, user };
}

/** Rotates the refresh token (single use) with a 30s grace window for parallel tabs. Reuse of an old token revokes the session. */
async function refresh(rawRefresh) {
  if (!rawRefresh) throw ApiError.unauthorized("Please sign in again.", "NO_REFRESH");
  let payload;
  try { payload = verifyRefresh(rawRefresh); } catch { throw ApiError.unauthorized("Please sign in again.", "REFRESH_INVALID"); }
  const hash = sha256(rawRefresh);
  const user = await User.findById(payload.sub).select("+refreshTokenHash +prevRefreshTokenHash +prevRefreshRotatedAt");
  if (!user || !user.isActive || !user.emailVerified || !user.orgId) throw ApiError.unauthorized("Please sign in again.", "REFRESH_INVALID");
  if ((user.tokenVersion || 0) !== (payload.tv || 0)) throw ApiError.unauthorized("Please sign in again.", "REFRESH_INVALID");

  if (user.refreshTokenHash === hash) {
    const newRefresh = signRefresh(user, randomToken(12));
    const rotated = await User.findOneAndUpdate(
      { _id: user._id, refreshTokenHash: hash },
      { $set: { refreshTokenHash: sha256(newRefresh), prevRefreshTokenHash: hash, prevRefreshRotatedAt: new Date() } },
      { new: true }
    );
    if (rotated) return { accessToken: signAccess(user), refreshToken: newRefresh, user };
    // lost a race with a parallel tab: fall through to the grace check
    const again = await User.findById(user._id).select("+prevRefreshTokenHash +prevRefreshRotatedAt");
    if (again?.prevRefreshTokenHash === hash) return { accessToken: signAccess(user), refreshToken: null, user };
  }
  if (user.prevRefreshTokenHash === hash && user.prevRefreshRotatedAt && Date.now() - user.prevRefreshRotatedAt.getTime() < REFRESH_GRACE_MS) {
    return { accessToken: signAccess(user), refreshToken: null, user }; // parallel tab: keep the cookie it already received
  }
  // an old/unknown token was replayed: assume theft and revoke every session
  await User.updateOne({ _id: user._id }, { $inc: { tokenVersion: 1 }, $set: { refreshTokenHash: null, prevRefreshTokenHash: null } });
  logger.warn("[auth] refresh token reuse detected; sessions revoked", { userId: String(user._id) });
  throw ApiError.unauthorized("Your session is no longer valid. Please sign in again.", "REFRESH_REUSE");
}

async function logout(userId) {
  if (userId) await User.updateOne({ _id: userId }, { $set: { refreshTokenHash: null, prevRefreshTokenHash: null } });
}

// ───────────────────────── passwords ─────────────────────────
async function forgotPassword(email) {
  const generic = { message: "If an account exists for this email, a reset link has been sent." };
  const user = await User.findOne({ email, emailVerified: true, isActive: true }).select("+passwordResetHash");
  if (!user) return generic;
  if (user.passwordResetExpires && user.passwordResetExpires.getTime() - env.resetTokenExpiresMin * 60000 + VERIFY_RESEND_COOLDOWN_MS > Date.now()) return generic; // cooldown
  const t = oneTimeToken();
  await User.updateOne({ _id: user._id }, { $set: { passwordResetHash: t.hash, passwordResetExpires: new Date(Date.now() + env.resetTokenExpiresMin * 60000) } });
  await mailer.sendPasswordResetEmail(user.email, user.name, t.raw);
  return env.isProd ? generic : { ...generic, devResetToken: t.raw };
}

async function resetPassword(rawToken, newPassword) {
  const user = await User.findOneAndUpdate(
    { passwordResetHash: sha256(rawToken), passwordResetExpires: { $gt: new Date() } },
    {
      $set: { passwordHash: await hashPassword(newPassword), passwordResetExpires: null, refreshTokenHash: null, prevRefreshTokenHash: null },
      $unset: { passwordResetHash: 1 },
      $inc: { tokenVersion: 1 },
    },
    { new: true }
  );
  if (!user) throw ApiError.badRequest("This reset link is invalid or has expired. Please request a new one.", null, "TOKEN_INVALID");
  loginLimiter.clear(user.email, "");
  return { message: "Password updated. Please sign in with your new password." };
}

async function changePassword(userId, currentPassword, newPassword, ip) {
  const user = await User.findById(userId).select("+passwordHash");
  if (!user || !(await bcrypt.compare(currentPassword, user.passwordHash || DUMMY_HASH))) throw ApiError.badRequest("Your current password is incorrect.", null, "WRONG_PASSWORD");
  if (currentPassword === newPassword) throw ApiError.badRequest("Choose a password you have not used before.");
  user.passwordHash = await hashPassword(newPassword);
  user.tokenVersion = (user.tokenVersion || 0) + 1; // signs out every other device
  await user.save();
  const tokens = await issueSession(user, { ip });
  return { ...tokens, user };
}

// ───────────────────────── profile ─────────────────────────
async function me(user, org) {
  const summary = await planService.usageSummary(org);
  const { WhatsAppNumber } = require("../../models");
  const numbers = await WhatsAppNumber.find({ orgId: org._id }).select("status displayPhone").lean();
  return {
    user: user.toSafe(),
    isAppOwner: require("../../middlewares/appOwner").isAppOwner(user),
    organization: {
      lifetimeFreeAccess: org.lifetimeFreeAccess === true,
      id: String(org._id),
      name: org.name,
      country: org.country,
      timezone: org.timezone,
      plan: org.plan,
      automationEnabled: org.automationEnabled !== false,
      sendWindow: org.sendWindow,
      status: org.status,
    },
    subscription: summary.subscription,
    limits: summary.limits,
    usage: summary.usage,
    whatsapp: { connected: numbers.filter((n) => n.status === "connected").length, total: numbers.length },
    productName: env.productName,
  };
}

async function updateProfile(user, org, { name, phone, organization }) {
  const set = {};
  if (name) set.name = name;
  if (phone) {
    const n = normalizePhone(phone, org.country);
    if (!n) throw ApiError.badRequest("Enter a valid phone number.");
    const taken = await User.findOne({ phone: n, emailVerified: true, _id: { $ne: user._id } }).select("_id").lean();
    if (taken) throw ApiError.conflict("This phone number is already registered.", null, "PHONE_EXISTS");
    set.phone = n;
  }
  try {
    if (Object.keys(set).length) await User.updateOne({ _id: user._id }, { $set: set });
  } catch (err) {
    if (err?.code === 11000) throw ApiError.conflict("This phone number is already registered.", null, "PHONE_EXISTS");
    throw err;
  }
  if (organization) {
    if (user.role !== "owner") throw ApiError.forbidden("Only the workspace owner can change workspace settings.");
    await orgService.updateOrganization(org._id, organization);
  }
  const freshUser = await User.findById(user._id);
  const freshOrg = await Organization.findById(org._id).lean();
  return me(freshUser, freshOrg);
}

// ───────────────────────── invites ─────────────────────────
async function acceptInvite({ token, password, name }) {
  const hash = sha256(token);
  const user = await User.findOneAndUpdate(
    { inviteHash: hash, inviteExpires: { $gt: new Date() }, inviteStatus: "invited" },
    {
      $set: { passwordHash: await hashPassword(password), emailVerified: true, inviteStatus: "accepted", isActive: true, inviteExpires: null, ...(name ? { name } : {}) },
      $unset: { inviteHash: 1 },
      $inc: { tokenVersion: 1 },
    },
    { new: true }
  );
  if (!user) throw ApiError.badRequest("This invitation is invalid or has expired. Ask your workspace owner to send a new one.", null, "TOKEN_INVALID");
  return user;
}

module.exports = { signup, resendVerification, verifyEmail, login, refresh, logout, forgotPassword, resetPassword, changePassword, me, updateProfile, acceptInvite, issueSession, hashPassword };
