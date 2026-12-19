const router = require("express").Router();
const c = require("../controllers/followUpController");
const v = require("../validators/followups");
const validate = require("../middlewares/validate");
const { authenticate } = require("../middlewares/auth");
const { requirePermission, requireActiveSubscription } = require("../middlewares/roleGuard");

router.use(authenticate);
router.get("/", requirePermission("followups.read"), c.list);
router.get("/summary", requirePermission("followups.read"), c.summary);
router.post("/", requirePermission("followups.write"), requireActiveSubscription, validate(v.create), c.create);
router.get("/:id", requirePermission("followups.read"), validate(v.idParam), c.getOne);
router.patch("/:id", requirePermission("followups.write"), validate(v.update), c.update);
router.delete("/:id", requirePermission("followups.write"), validate(v.idParam), c.remove);
module.exports = router;
