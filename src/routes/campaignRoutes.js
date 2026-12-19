const router = require("express").Router();
const c = require("../controllers/campaignController");
const v = require("../validators/campaigns");
const validate = require("../middlewares/validate");
const { authenticate } = require("../middlewares/auth");
const { requirePermission, requireActiveSubscription } = require("../middlewares/roleGuard");

router.use(authenticate);
const read = requirePermission("campaigns.read");
const write = [requirePermission("campaigns.write"), requireActiveSubscription];

router.get("/", read, validate(v.listQuery), c.list);
router.post("/", write, validate(v.create), c.create);
router.post("/estimate", read, validate(v.estimate), c.estimate);
router.post("/test-send", write, validate(v.testSend), c.testSend);
router.get("/:id", read, validate(v.idParam), c.getOne);
router.patch("/:id", write, validate(v.update), c.update);
router.delete("/:id", write, validate(v.idParam), c.remove);
router.post("/:id/clone", write, validate(v.idParam), c.clone);
router.post("/:id/launch", write, validate(v.launch), c.launch);
router.post("/:id/pause", requirePermission("campaigns.write"), validate(v.idParam), c.pause);
router.post("/:id/resume", write, validate(v.idParam), c.resume);
router.post("/:id/cancel", requirePermission("campaigns.write"), validate(v.idParam), c.cancel);
router.post("/:id/retry-failed", write, validate(v.idParam), c.retryFailed);
router.get("/:id/stats", read, validate(v.idParam), c.stats);
router.get("/:id/failures", read, validate(v.idParam), c.failures);
router.get("/:id/recipients", read, validate(v.recipientsQuery), c.recipients);

module.exports = router;
