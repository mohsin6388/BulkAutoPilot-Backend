const router = require("express").Router();
const rateLimit = require("express-rate-limit");
const c = require("../controllers/inboxController");
const v = require("../validators/inbox");
const validate = require("../middlewares/validate");
const { authenticate } = require("../middlewares/auth");
const { requirePermission, requireActiveSubscription } = require("../middlewares/roleGuard");

const improveLimiter = rateLimit({ windowMs: 10 * 60 * 1000, max: 15, standardHeaders: true, legacyHeaders: false, handler: (req, res) => res.status(429).json({ success: false, message: "Too many AI requests. Please wait a few minutes." }) });

router.use(authenticate);
router.get("/script", requirePermission("ai.read"), c.getScript);
router.put("/script", requirePermission("inbox.reply"), validate(v.script), c.saveScript);
router.post("/script/reset", requirePermission("inbox.reply"), c.resetScript);
router.post("/script/improve", requirePermission("inbox.reply"), requireActiveSubscription, improveLimiter, validate(v.improve), c.improveScript);
router.get("/script/examples", requirePermission("ai.read"), c.examples);
module.exports = router;
