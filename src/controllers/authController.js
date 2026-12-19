const env = require("../config/env");
const asyncHandler = require("../utils/asyncHandler");
const ApiResponse = require("../utils/ApiResponse");
const ApiError = require("../utils/ApiError");
const authService = require("../services/auth/authService");
const { audit } = require("../services/audit/auditService");
const { verifyRefresh } = require("../utils/tokens");

const REFRESH_COOKIE = "ba_refresh";
const cookieOpts = () => ({
  httpOnly: true,
  secure: env.cookie.secure,
  sameSite: env.cookie.sameSite,
  domain: env.cookie.domain,
  path: "/api/auth",
  maxAge: 30 * 24 * 3600 * 1000,
});
const setRefresh = (res, token) => { if (token) res.cookie(REFRESH_COOKIE, token, cookieOpts()); };
const clearRefresh = (res) => res.clearCookie(REFRESH_COOKIE, { ...cookieOpts(), maxAge: undefined });

const signup = asyncHandler(async (req, res) => ApiResponse.created(res, await authService.signup(req.body), "Account created. Please verify your email."));
const resendVerification = asyncHandler(async (req, res) => {
  const r = await authService.resendVerification(req.body.email);
  ApiResponse.ok(res, r, r.message);
});

const verifyEmail = asyncHandler(async (req, res) => {
  const { user, org } = await authService.verifyEmail(req.body.token);
  const tokens = await authService.issueSession(user, { ip: req.ip });
  setRefresh(res, tokens.refreshToken);
  const orgDoc = { _id: org._id, name: org.name, ...org };
  const data = await authService.me(user, orgDoc);
  await audit({ ...req, user, org: orgDoc }, "auth.verify_email", { entity: "user", entityId: user._id });
  ApiResponse.ok(res, { accessToken: tokens.accessToken, ...data }, "Email verified. Your workspace is ready.");
});

const login = asyncHandler(async (req, res) => {
  const { accessToken, refreshToken, user } = await authService.login({ ...req.body, ip: req.ip });
  setRefresh(res, refreshToken);
  const { Organization } = require("../models");
  const org = await Organization.findById(user.orgId).lean();
  const data = await authService.me(user, org);
  ApiResponse.ok(res, { accessToken, ...data }, "Signed in.");
});

const refresh = asyncHandler(async (req, res) => {
  try {
    const { accessToken, refreshToken } = await authService.refresh(req.cookies?.[REFRESH_COOKIE]);
    setRefresh(res, refreshToken);
    ApiResponse.ok(res, { accessToken });
  } catch (err) {
    clearRefresh(res);
    throw err;
  }
});

const logout = asyncHandler(async (req, res) => {
  let userId = null;
  try { userId = verifyRefresh(req.cookies?.[REFRESH_COOKIE])?.sub; } catch { /* already signed out */ }
  await authService.logout(userId);
  clearRefresh(res);
  ApiResponse.ok(res, null, "Signed out.");
});

const forgotPassword = asyncHandler(async (req, res) => {
  const r = await authService.forgotPassword(req.body.email);
  ApiResponse.ok(res, r, r.message);
});
const resetPassword = asyncHandler(async (req, res) => {
  const r = await authService.resetPassword(req.body.token, req.body.password);
  clearRefresh(res);
  ApiResponse.ok(res, null, r.message);
});

const changePassword = asyncHandler(async (req, res) => {
  const { accessToken, refreshToken } = await authService.changePassword(req.user._id, req.body.currentPassword, req.body.newPassword, req.ip);
  setRefresh(res, refreshToken);
  await audit(req, "auth.change_password", { entity: "user", entityId: req.user._id });
  ApiResponse.ok(res, { accessToken }, "Password changed. Other devices were signed out.");
});

const getMe = asyncHandler(async (req, res) => ApiResponse.ok(res, await authService.me(req.user, req.org)));
const updateProfile = asyncHandler(async (req, res) => {
  const data = await authService.updateProfile(req.user, req.org, req.body);
  await audit(req, "profile.update", { entity: "user", entityId: req.user._id, meta: { fields: Object.keys(req.body) } });
  ApiResponse.ok(res, data, "Profile updated.");
});

const acceptInvite = asyncHandler(async (req, res) => {
  const user = await authService.acceptInvite(req.body);
  const tokens = await authService.issueSession(user, { ip: req.ip });
  setRefresh(res, tokens.refreshToken);
  const { Organization } = require("../models");
  const org = await Organization.findById(user.orgId).lean();
  if (!org) throw ApiError.notFound("Workspace not found.");
  ApiResponse.ok(res, { accessToken: tokens.accessToken, ...(await authService.me(user, org)) }, "Welcome to the team!");
});

module.exports = { signup, resendVerification, verifyEmail, login, refresh, logout, forgotPassword, resetPassword, changePassword, getMe, updateProfile, acceptInvite };
