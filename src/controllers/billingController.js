const asyncHandler = require("../utils/asyncHandler");
const ApiResponse = require("../utils/ApiResponse");
const ApiError = require("../utils/ApiError");
const { getBillingProvider } = require("../services/billing/billingProvider");
const { catalog } = require("../config/billingPlans");
const { audit } = require("../services/audit/auditService");

const plans = asyncHandler(async (req, res) => {
  const b = getBillingProvider();
  ApiResponse.ok(res, {
    currency: "INR",
    billing: b.describe(),
    current: {
      plan: req.org.plan,
      planExpiresAt: req.org.planExpiresAt || null,
    },
    plans: catalog(),
  });
});

const checkout = asyncHandler(async (req, res) => {
  const b = getBillingProvider();
  if (!b.describe().paymentsEnabled)
    throw ApiError.badRequest(
      "Online payments are not enabled yet. Please contact support.",
    );
  const r = await b.createCheckout(req.org, req.user, req.body);
  ApiResponse.ok(res, r);
});

const verify = asyncHandler(async (req, res) => {
  const b = getBillingProvider();
  if (!b.describe().paymentsEnabled)
    throw ApiError.badRequest("Online payments are not enabled yet.");
  const r = await b.verify(req.org, req.body);
  await audit(req, "billing.paid", {
    entity: "organization",
    entityId: String(req.org._id),
    meta: { plan: r.plan, orderId: req.body.orderId },
  });
  ApiResponse.ok(res, r, "Payment successful. Your plan is active.");
});

// Public (signature-checked). Always 200 for valid events so Razorpay does not retry forever.
const webhook = asyncHandler(async (req, res) => {
  const r = await getBillingProvider().handleWebhook(
    req.rawBody,
    req.get("x-razorpay-signature"),
  );
  res.status(200).json({ received: true, ...r });
});

module.exports = { plans, checkout, verify, webhook };
