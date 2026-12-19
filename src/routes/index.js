const router = require("express").Router();

router.use("/auth", require("./authRoutes"));
// webhook BEFORE the authenticated /whatsapp router
router.use("/whatsapp/webhook", require("./webhookRoutes"));
router.use("/whatsapp", require("./whatsappRoutes"));
router.use("/contacts", require("./contactRoutes"));
router.use("/templates", require("./templateRoutes"));
router.use("/campaigns", require("./campaignRoutes"));
router.use("/followups", require("./followUpRoutes"));
router.use("/inbox", require("./inboxRoutes"));
router.use("/ai", require("./aiRoutes"));
router.use("/leads", require("./leadRoutes"));
router.use("/", require("./miscRoutes")); // /dashboard /notifications /team /settings

module.exports = router;
