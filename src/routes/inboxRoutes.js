const router = require("express").Router();
const c = require("../controllers/inboxController");
const v = require("../validators/inbox");
const validate = require("../middlewares/validate");
const { authenticate } = require("../middlewares/auth");
const { requirePermission, requireActiveSubscription } = require("../middlewares/roleGuard");

router.use(authenticate);
const read = requirePermission("inbox.read");
router.get("/conversations", read, validate(v.list), c.list);
router.get("/unread", read, c.unread);
router.get("/conversations/:id", read, validate(v.idParam), c.detail);
router.get("/conversations/:id/messages", read, validate(v.messages), c.messages);
router.post("/conversations/:id/read", read, validate(v.idParam), c.markRead);
router.post("/conversations/:id/handled", requirePermission("inbox.reply"), validate(v.handled), c.handled);
router.post("/conversations/:id/ai", requirePermission("inbox.reply"), validate(v.aiPause), c.aiPause);
router.post("/conversations/:id/reply", requirePermission("inbox.reply"), requireActiveSubscription, validate(v.reply), c.reply);
module.exports = router;
