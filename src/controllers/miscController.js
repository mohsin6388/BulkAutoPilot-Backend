// const asyncHandler = require("../utils/asyncHandler");
// const ApiResponse = require("../utils/ApiResponse");
// const { AuditLog } = require("../models");
// const dashboard = require("../services/dashboard/dashboardService");
// const notifications = require("../services/notifications/notificationQueries");
// const team = require("../services/team/teamService");
// const settings = require("../services/org/settingsService");
// const { audit } = require("../services/audit/auditService");
// const { emitToOrg } = require("../sockets/hub");

// const getDashboard = asyncHandler(async (req, res) => ApiResponse.ok(res, await dashboard.get(req.org, req.query)));

// const notifList = asyncHandler(async (req, res) => ApiResponse.ok(res, await notifications.list(req.org._id, req.user._id, req.query)));
// const notifRead = asyncHandler(async (req, res) => ApiResponse.ok(res, await notifications.markRead(req.org._id, req.user._id, req.params.id)));
// const notifReadAll = asyncHandler(async (req, res) => ApiResponse.ok(res, await notifications.markAllRead(req.org._id, req.user._id)));

// const teamList = asyncHandler(async (req, res) => ApiResponse.ok(res, await team.list(req.org._id)));
// const teamInvite = asyncHandler(async (req, res) => {
//   const r = await team.invite(req.org, req.user, req.body);
//   await audit(req, "team.invite", { entity: "user", entityId: r.member.id, meta: { email: r.member.email } });
//   ApiResponse.created(res, r, r.emailSent ? "Invitation sent." : "Invitation created. The email could not be sent; use Resend.");
// });
// const teamResend = asyncHandler(async (req, res) => ApiResponse.ok(res, await team.resend(req.org, req.user, req.params.id), "Invitation sent again."));
// const teamDeactivate = asyncHandler(async (req, res) => {
//   const r = await team.deactivate(req.org, req.user, req.params.id);
//   await audit(req, "team.deactivate", { entity: "user", entityId: req.params.id });
//   ApiResponse.ok(res, r, "Team member deactivated.");
// });
// const teamReactivate = asyncHandler(async (req, res) => {
//   const r = await team.reactivate(req.org, req.params.id);
//   await audit(req, "team.reactivate", { entity: "user", entityId: req.params.id });
//   ApiResponse.ok(res, r, "Team member reactivated.");
// });

// const getSettings = asyncHandler(async (req, res) => ApiResponse.ok(res, await settings.get(req.org)));
// const updateSettings = asyncHandler(async (req, res) => {
//   const r = await settings.update(req.org, req.body);
//   await audit(req, "settings.update", { entity: "organization", entityId: req.org._id, meta: req.body });
//   ApiResponse.ok(res, r, "Settings saved.");
// });
// const getPlan = asyncHandler(async (req, res) => ApiResponse.ok(res, await settings.plan(req.org)));
// const setAutomation = asyncHandler(async (req, res) => {
//   const r = await settings.setAutomation(req.org, req.user, req.body.enabled);
//   await audit(req, "automation.toggle", { entity: "organization", entityId: req.org._id, meta: { from: r.previous, to: r.enabled } });
//   emitToOrg(req.org._id, "automation:update", { enabled: r.enabled });
//   ApiResponse.ok(res, { enabled: r.enabled }, r.enabled ? "Automation is ON: the AI replies and follow-ups are active." : "Automation is OFF: no AI replies or automatic follow-ups. Manual replies and campaigns still work.");
// });
// const auditList = asyncHandler(async (req, res) => {
//   const { page, limit, action } = req.query;
//   const q = { orgId: req.org._id, ...(action ? { action } : {}) };
//   const [items, total] = await Promise.all([AuditLog.find(q).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(), AuditLog.countDocuments(q)]);
//   ApiResponse.ok(res, { items: items.map((a) => ({ id: String(a._id), action: a.action, entity: a.entity, entityId: a.entityId, userId: a.userId ? String(a.userId) : null, meta: a.meta, createdAt: a.createdAt })), page, limit, total, pages: Math.ceil(total / limit) });
// });

// module.exports = { getDashboard, notifList, notifRead, notifReadAll, teamList, teamInvite, teamResend, teamDeactivate, teamReactivate, getSettings, updateSettings, getPlan, setAutomation, auditList };

const asyncHandler = require("../utils/asyncHandler");
const ApiResponse = require("../utils/ApiResponse");
const { AuditLog } = require("../models");
const dashboard = require("../services/dashboard/dashboardService");
const notifications = require("../services/notifications/notificationQueries");
const team = require("../services/team/teamService");
const settings = require("../services/org/settingsService");
const { audit } = require("../services/audit/auditService");
const { emitToOrg } = require("../sockets/hub");

const metaBilling = require("../services/billing/metaBillingService");
const getMetaBilling = asyncHandler(async (req, res) =>
  ApiResponse.ok(res, await metaBilling.get(req.org, req.query)),
);
const getDashboard = asyncHandler(async (req, res) =>
  ApiResponse.ok(res, await dashboard.get(req.org, req.query)),
);

const notifList = asyncHandler(async (req, res) =>
  ApiResponse.ok(
    res,
    await notifications.list(req.org._id, req.user._id, req.query),
  ),
);
const notifRead = asyncHandler(async (req, res) =>
  ApiResponse.ok(
    res,
    await notifications.markRead(req.org._id, req.user._id, req.params.id),
  ),
);
const notifReadAll = asyncHandler(async (req, res) =>
  ApiResponse.ok(
    res,
    await notifications.markAllRead(req.org._id, req.user._id),
  ),
);

const teamList = asyncHandler(async (req, res) =>
  ApiResponse.ok(res, await team.list(req.org._id)),
);
const teamInvite = asyncHandler(async (req, res) => {
  const r = await team.invite(req.org, req.user, req.body);
  await audit(req, "team.invite", {
    entity: "user",
    entityId: r.member.id,
    meta: { email: r.member.email },
  });
  ApiResponse.created(
    res,
    r,
    r.emailSent
      ? "Invitation sent."
      : "Invitation created. The email could not be sent; use Resend.",
  );
});
const teamResend = asyncHandler(async (req, res) =>
  ApiResponse.ok(
    res,
    await team.resend(req.org, req.user, req.params.id),
    "Invitation sent again.",
  ),
);
const teamDeactivate = asyncHandler(async (req, res) => {
  const r = await team.deactivate(req.org, req.user, req.params.id);
  await audit(req, "team.deactivate", {
    entity: "user",
    entityId: req.params.id,
  });
  ApiResponse.ok(res, r, "Team member deactivated.");
});
const teamReactivate = asyncHandler(async (req, res) => {
  const r = await team.reactivate(req.org, req.params.id);
  await audit(req, "team.reactivate", {
    entity: "user",
    entityId: req.params.id,
  });
  ApiResponse.ok(res, r, "Team member reactivated.");
});

const getSettings = asyncHandler(async (req, res) =>
  ApiResponse.ok(res, await settings.get(req.org)),
);
const updateSettings = asyncHandler(async (req, res) => {
  const r = await settings.update(req.org, req.body);
  await audit(req, "settings.update", {
    entity: "organization",
    entityId: req.org._id,
    meta: req.body,
  });
  ApiResponse.ok(res, r, "Settings saved.");
});
const getPlan = asyncHandler(async (req, res) =>
  ApiResponse.ok(res, await settings.plan(req.org)),
);
const setAutomation = asyncHandler(async (req, res) => {
  const r = await settings.setAutomation(req.org, req.user, req.body.enabled);
  await audit(req, "automation.toggle", {
    entity: "organization",
    entityId: req.org._id,
    meta: { from: r.previous, to: r.enabled },
  });
  emitToOrg(req.org._id, "automation:update", { enabled: r.enabled });
  ApiResponse.ok(
    res,
    { enabled: r.enabled },
    r.enabled
      ? "Automation is ON: the AI replies and follow-ups are active."
      : "Automation is OFF: no AI replies or automatic follow-ups. Manual replies and campaigns still work.",
  );
});
const auditList = asyncHandler(async (req, res) => {
  const { page, limit, action } = req.query;
  const q = { orgId: req.org._id, ...(action ? { action } : {}) };
  const [items, total] = await Promise.all([
    AuditLog.find(q)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    AuditLog.countDocuments(q),
  ]);
  ApiResponse.ok(res, {
    items: items.map((a) => ({
      id: String(a._id),
      action: a.action,
      entity: a.entity,
      entityId: a.entityId,
      userId: a.userId ? String(a.userId) : null,
      meta: a.meta,
      createdAt: a.createdAt,
    })),
    page,
    limit,
    total,
    pages: Math.ceil(total / limit),
  });
});

module.exports = {
  getMetaBilling,
  getDashboard,
  notifList,
  notifRead,
  notifReadAll,
  teamList,
  teamInvite,
  teamResend,
  teamDeactivate,
  teamReactivate,
  getSettings,
  updateSettings,
  getPlan,
  setAutomation,
  auditList,
};
