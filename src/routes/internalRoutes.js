const router = require("express").Router();
const env = require("../config/env");
const c = require("../controllers/internalWebhookController");
const verifyInternalWebhook = require("../middlewares/verifyInternalWebhook");

// Server-to-server only (Visitsly backend -> this API). Mounted at /api/internal/visitsly. This is NOT a Meta-facing URL.
router.use((req, res, next) =>
  env.meta.forwardedWebhookEnabled ? next() : res.sendStatus(404),
);
router.get("/ping", verifyInternalWebhook, c.ping);
router.post("/whatsapp-webhook", verifyInternalWebhook, c.receive);

module.exports = router;
