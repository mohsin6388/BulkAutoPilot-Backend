const router = require("express").Router();
const c = require("../controllers/contactController");
const v = require("../validators/contacts");
const { z, idParams } = require("../validators/common");
const validate = require("../middlewares/validate");
const { authenticate, withTenant } = require("../middlewares/auth");
const { requirePermission, requireActiveSubscription } = require("../middlewares/roleGuard");
const { sheetUpload } = require("../middlewares/upload");
const { uploadLimiter } = require("../middlewares/rateLimit");

router.use(authenticate);
const read = requirePermission("contacts.read");
const write = [requirePermission("contacts.write"), requireActiveSubscription];
const imp = [requirePermission("contacts.import"), requireActiveSubscription];

router.get("/", read, validate(v.listQuery), c.list);
router.post("/", write, validate(v.create), c.create);
router.get("/tags", read, c.tags);
router.post("/bulk-delete", write, validate(v.bulkDelete), c.bulkDelete);
router.post("/bulk-tags", write, validate(v.bulkTag), c.bulkTag);

// sheet import (static paths BEFORE /:id)
router.post("/import/preview", imp, uploadLimiter, sheetUpload, withTenant, c.importPreview);
router.post("/import/audience-preview", imp, uploadLimiter, sheetUpload, withTenant, c.importPreviewAudience);
router.post("/import/:id/validate", imp, validate(v.importValidate), c.importValidate);
router.post("/import/:id/confirm", imp, validate(v.importConfirm), c.importConfirm);
router.get("/imports", read, validate(v.importList), c.importList);
router.get("/imports/:id", read, validate(v.importIdParams), c.importGet);

router.get("/:id", read, validate({ params: idParams }), c.getOne);
router.patch("/:id", write, validate(v.update), c.update);
router.delete("/:id", write, validate({ params: idParams }), c.remove);

module.exports = router;
