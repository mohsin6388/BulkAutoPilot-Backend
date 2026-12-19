const router = require("express").Router();
const c = require("../controllers/leadController");
const v = require("../validators/leads");
const validate = require("../middlewares/validate");
const { authenticate } = require("../middlewares/auth");
const { requirePermission } = require("../middlewares/roleGuard");

router.use(authenticate);
router.get("/", requirePermission("leads.read"), validate(v.list), c.list);
router.get("/export", requirePermission("leads.read"), validate(v.exportQ), c.exportCsv);
router.get("/:id", requirePermission("leads.read"), validate(v.idParam), c.getOne);
router.patch("/:id", requirePermission("leads.write"), validate(v.update), c.update);
router.post("/:id/notes", requirePermission("leads.write"), validate(v.note), c.addNote);
router.delete("/:id/notes/:noteId", requirePermission("leads.write"), validate(v.noteDelete), c.removeNote);
module.exports = router;
