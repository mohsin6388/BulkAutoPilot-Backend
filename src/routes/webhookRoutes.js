// const router = require("express").Router();
// const c = require("../controllers/webhookController");
// const verifyMetaSignature = require("../middlewares/verifyMetaSignature");

// // Own endpoint of THIS product: GET (verify) + POST (events). Mounted at /api/whatsapp/webhook
// router.get("/", c.verify);
// router.post("/", verifyMetaSignature, c.receive);

// module.exports = router;

const router = require("express").Router();
const env = require("../config/env");
const c = require("../controllers/webhookController");
const verifyMetaSignature = require("../middlewares/verifyMetaSignature");

// This product's OWN Meta-facing endpoint (GET verify + POST events), mounted at /api/whatsapp/webhook.
// With the shared Meta app the only public webhook is Visitsly's, so by default (WEBHOOK_INGEST_MODE=forwarded) this
// endpoint is switched off and events arrive through /api/internal/visitsly/whatsapp-webhook instead.
router.use((req, res, next) =>
  env.meta.directWebhookEnabled ? next() : res.sendStatus(404),
);
router.get("/", c.verify);
router.post("/", verifyMetaSignature, c.receive);

module.exports = router;
