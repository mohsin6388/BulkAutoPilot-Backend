const router = require("express").Router();
const c = require("../controllers/whatsappController");
const v = require("../validators/whatsapp");
const validate = require("../middlewares/validate");
const { authenticate } = require("../middlewares/auth");
const { requirePermission, requireOwner } = require("../middlewares/roleGuard");

router.use(authenticate);
router.get("/config", requirePermission("whatsapp.read"), c.config);
router.get("/numbers", requirePermission("whatsapp.read"), c.list);
router.post("/connect/prepare", requireOwner, validate(v.prepare), c.prepare);
router.post("/connect/complete", requireOwner, validate(v.complete), c.complete);
router.post("/connect/manual", requireOwner, validate(v.manual), c.manual);
router.get("/numbers/:id/health", requirePermission("whatsapp.read"), validate(v.idParam), c.health);
router.get("/numbers/:id/diagnostics", requirePermission("whatsapp.read"), validate(v.idParam), c.diagnostics);
router.post("/numbers/:id/resubscribe", requireOwner, validate(v.idParam), c.resubscribe);
router.post("/numbers/:id/default", requireOwner, validate(v.idParam), c.setDefault);
router.post("/numbers/:id/coexistence-sync", requireOwner, validate(v.idParam), c.syncCoexistence);
router.delete("/numbers/:id", requireOwner, validate(v.idParam), c.disconnect);

module.exports = router;
