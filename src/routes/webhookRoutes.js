const router = require("express").Router();
const c = require("../controllers/webhookController");
const verifyMetaSignature = require("../middlewares/verifyMetaSignature");

// Own endpoint of THIS product: GET (verify) + POST (events). Mounted at /api/whatsapp/webhook
router.get("/", c.verify);
router.post("/", verifyMetaSignature, c.receive);

module.exports = router;
