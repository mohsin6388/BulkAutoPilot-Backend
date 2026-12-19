const router = require("express").Router();
const c = require("../controllers/templateController");
const v = require("../validators/templates");
const validate = require("../middlewares/validate");
const { authenticate, withTenant } = require("../middlewares/auth");
const { requirePermission, requireActiveSubscription } = require("../middlewares/roleGuard");
const { mediaUpload } = require("../middlewares/upload");
const { uploadLimiter } = require("../middlewares/rateLimit");

router.use(authenticate);
router.get("/", requirePermission("templates.read"), validate(v.listQuery), c.list);
router.post("/", requirePermission("templates.write"), requireActiveSubscription, validate(v.create), c.create);
router.post("/sync", requirePermission("templates.write"), validate(v.sync), c.sync);
router.post("/media", requirePermission("templates.write"), requireActiveSubscription, uploadLimiter, mediaUpload, withTenant, c.upload);
router.get("/:id", requirePermission("templates.read"), validate(v.idParam), c.getOne);
router.delete("/:id", requirePermission("templates.write"), validate(v.idParam), c.remove);

module.exports = router;
