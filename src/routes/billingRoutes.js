const router = require("express").Router();
const { z } = require("zod");
const c = require("../controllers/billingController");
const validate = require("../middlewares/validate");
const { authenticate } = require("../middlewares/auth");
const { requirePermission, requireOwner } = require("../middlewares/roleGuard");

// Razorpay server-to-server call: no user session, protected by the webhook signature
router.post("/razorpay/webhook", c.webhook);

router.use(authenticate);
router.get("/plans", requirePermission("settings.read"), c.plans);
router.post(
  "/checkout",
  requireOwner,
  validate({
    body: z.object({
      plan: z.enum(["starter", "growth", "enterprise"]),
      months: z.union([z.literal(1), z.literal(12)]).default(1),
    }),
  }),
  c.checkout,
);
router.post(
  "/verify",
  requireOwner,
  validate({
    body: z.object({
      orderId: z.string().min(5).max(80),
      paymentId: z.string().min(5).max(80),
      signature: z.string().min(10).max(200),
    }),
  }),
  c.verify,
);

module.exports = router;
