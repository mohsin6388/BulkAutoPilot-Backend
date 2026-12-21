// const router = require("express").Router();
// const c = require("../controllers/miscController");
// const v = require("../validators/misc");
// const validate = require("../middlewares/validate");
// const { authenticate } = require("../middlewares/auth");
// const { requirePermission, requireOwner, requireActiveSubscription } = require("../middlewares/roleGuard");
// const { mailLimiter } = require("../middlewares/rateLimit");

// // only handle our own prefixes here, so unknown /api/* paths still end in a clean 404 (not a 401)
// router.use((req, res, next) => (/^\/(dashboard|notifications|team|settings)(\/|$)/.test(req.path) ? next() : next("router")));
// router.use(authenticate);

// router.get("/dashboard", requirePermission("dashboard.read"), validate(v.dashboard), c.getDashboard);

// router.get("/notifications", requirePermission("notifications.read"), validate(v.notifications), c.notifList);
// router.post("/notifications/read-all", requirePermission("notifications.read"), c.notifReadAll);
// router.post("/notifications/:id/read", requirePermission("notifications.read"), validate(v.idParam), c.notifRead);

// router.get("/team", requirePermission("team.read"), c.teamList);
// router.post("/team/invite", requireOwner, requireActiveSubscription, mailLimiter, validate(v.invite), c.teamInvite);
// router.post("/team/:id/resend", requireOwner, mailLimiter, validate(v.idParam), c.teamResend);
// router.post("/team/:id/deactivate", requireOwner, validate(v.idParam), c.teamDeactivate);
// router.post("/team/:id/reactivate", requireOwner, validate(v.idParam), c.teamReactivate);

// router.get("/settings", requirePermission("settings.read"), c.getSettings);
// router.patch("/settings", requireOwner, validate(v.settings), c.updateSettings);
// router.get("/settings/plan", requirePermission("settings.read"), c.getPlan);
// router.put("/settings/automation", requirePermission("inbox.reply"), validate(v.automation), c.setAutomation);
// router.get("/settings/audit-logs", requireOwner, validate(v.audit), c.auditList);

// module.exports = router;

const router = require("express").Router();
const c = require("../controllers/miscController");
const v = require("../validators/misc");
const validate = require("../middlewares/validate");
const { authenticate } = require("../middlewares/auth");
const {
  requirePermission,
  requireOwner,
  requireActiveSubscription,
} = require("../middlewares/roleGuard");
const { mailLimiter } = require("../middlewares/rateLimit");

// only handle our own prefixes here, so unknown /api/* paths still end in a clean 404 (not a 401)
router.use((req, res, next) =>
  /^\/(dashboard|notifications|team|settings)(\/|$)/.test(req.path)
    ? next()
    : next("router"),
);
router.use(authenticate);

router.get(
  "/dashboard/meta-billing",
  requirePermission("dashboard.read"),
  validate(v.metaBilling),
  c.getMetaBilling,
);
router.get(
  "/dashboard",
  requirePermission("dashboard.read"),
  validate(v.dashboard),
  c.getDashboard,
);

router.get(
  "/notifications",
  requirePermission("notifications.read"),
  validate(v.notifications),
  c.notifList,
);
router.post(
  "/notifications/read-all",
  requirePermission("notifications.read"),
  c.notifReadAll,
);
router.post(
  "/notifications/:id/read",
  requirePermission("notifications.read"),
  validate(v.idParam),
  c.notifRead,
);

router.get("/team", requirePermission("team.read"), c.teamList);
router.post(
  "/team/invite",
  requireOwner,
  requireActiveSubscription,
  mailLimiter,
  validate(v.invite),
  c.teamInvite,
);
router.post(
  "/team/:id/resend",
  requireOwner,
  mailLimiter,
  validate(v.idParam),
  c.teamResend,
);
router.post(
  "/team/:id/deactivate",
  requireOwner,
  validate(v.idParam),
  c.teamDeactivate,
);
router.post(
  "/team/:id/reactivate",
  requireOwner,
  validate(v.idParam),
  c.teamReactivate,
);

router.get("/settings", requirePermission("settings.read"), c.getSettings);
router.patch("/settings", requireOwner, validate(v.settings), c.updateSettings);
router.get("/settings/plan", requirePermission("settings.read"), c.getPlan);
router.put(
  "/settings/automation",
  requirePermission("inbox.reply"),
  validate(v.automation),
  c.setAutomation,
);
router.get(
  "/settings/audit-logs",
  requireOwner,
  validate(v.audit),
  c.auditList,
);

module.exports = router;
