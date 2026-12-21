// const crypto = require("crypto");
// const axios = require("axios");
// const { Organization, Payment } = require("../../models");
// const orgCache = require("../org/orgCache");
// const ApiError = require("../../utils/ApiError");
// const safeCompare = require("../../utils/safeCompare");
// const logger = require("../../utils/logger");
// const { BUYABLE, planPrice } = require("../../config/billingPlans");

// const API = "https://api.razorpay.com/v1";
// const keys = () => ({
//   id: process.env.RAZORPAY_KEY_ID || "",
//   secret: process.env.RAZORPAY_KEY_SECRET || "",
//   webhook: process.env.RAZORPAY_WEBHOOK_SECRET || "",
// });
// const hmac = (secret, body) =>
//   crypto.createHmac("sha256", secret).update(body).digest("hex");
// const rz = () => {
//   const k = keys();
//   return axios.create({
//     baseURL: API,
//     auth: { username: k.id, password: k.secret },
//     timeout: 20000,
//   });
// };
// const rzError = (e, fallback) =>
//   ApiError.badRequest(e?.response?.data?.error?.description || fallback);

// /** Extends an existing active period of the same plan, otherwise starts from now. */
// function nextExpiry(org, plan, months, now = new Date()) {
//   const same =
//     org.plan === plan && org.planExpiresAt && new Date(org.planExpiresAt) > now;
//   const d = new Date(same ? org.planExpiresAt : now);
//   d.setMonth(d.getMonth() + months);
//   return d;
// }

// /** Marks the payment paid exactly once (atomic) and switches the plan. Safe to call from verify AND webhook. */
// async function activate(orderId, paymentId, method) {
//   const pay = await Payment.findOneAndUpdate(
//     { orderId, status: { $ne: "paid" } },
//     { $set: { status: "paid", paymentId, method, paidAt: new Date() } },
//     { new: true },
//   );
//   if (!pay) return { already: true };
//   const org = await Organization.findById(pay.orgId).lean();
//   if (!org) return { already: false, missingOrg: true };
//   const expires = nextExpiry(org, pay.plan, pay.months);
//   await Organization.updateOne(
//     { _id: org._id },
//     {
//       $set: {
//         plan: pay.plan,
//         planExpiresAt: expires,
//         "billing.provider": "razorpay",
//         "billing.status": "active",
//         "billing.currentPeriodEnd": expires,
//       },
//     },
//   );
//   orgCache.invalidate(org._id);
//   logger.info("[billing] plan activated", {
//     orgId: String(org._id),
//     plan: pay.plan,
//     months: pay.months,
//     orderId,
//   });
//   return { already: false, plan: pay.plan, expiresAt: expires };
// }

// class RazorpayBillingProvider {
//   get name() {
//     return "razorpay";
//   }
//   describe() {
//     return { provider: "razorpay", paymentsEnabled: true, keyId: keys().id };
//   }

//   async createCheckout(org, user, { plan, months }) {
//     if (!BUYABLE.includes(plan))
//       throw ApiError.badRequest(
//         "This plan cannot be bought online. Please contact support.",
//       );
//     const m = months === 12 ? 12 : 1;
//     const rupees = planPrice(plan, m);
//     if (!rupees)
//       throw ApiError.badRequest(
//         "This plan or billing period is not available right now.",
//       );
//     const amount = Math.round(rupees * 100);
//     let order;
//     try {
//       ({ data: order } = await rz().post("/orders", {
//         amount,
//         currency: "INR",
//         receipt: `ba_${String(org._id).slice(-12)}_${Date.now().toString(36)}`,
//         notes: { orgId: String(org._id), plan, months: String(m) },
//       }));
//     } catch (e) {
//       logger.error("[billing] order failed", {
//         err: e?.response?.data || e.message,
//       });
//       throw rzError(e, "Could not start the payment. Please try again.");
//     }
//     await Payment.create({
//       orgId: org._id,
//       userId: user._id,
//       plan,
//       months: m,
//       amount,
//       orderId: order.id,
//     });
//     return {
//       keyId: keys().id,
//       orderId: order.id,
//       amount,
//       currency: "INR",
//       name: process.env.PRODUCT_NAME || "BulkAutopilot",
//       description: `${plan[0].toUpperCase()}${plan.slice(1)} plan, ${m === 12 ? "1 year" : "1 month"}`,
//       prefill: { name: user.name, email: user.email },
//     };
//   }

//   /** Browser says "paid": check the signature, then ask Razorpay itself whether the payment is really captured. */
//   async verify(org, { orderId, paymentId, signature }) {
//     const k = keys();
//     if (!safeCompare(hmac(k.secret, `${orderId}|${paymentId}`), signature))
//       throw ApiError.badRequest("Payment signature is invalid.");
//     const pay = await Payment.findOne({ orderId, orgId: org._id });
//     if (!pay) throw ApiError.notFound("Payment order not found.");
//     if (pay.status === "paid") return { already: true, plan: pay.plan };
//     let p;
//     try {
//       ({ data: p } = await rz().get(`/payments/${paymentId}`));
//       if (p.status === "authorized")
//         ({ data: p } = await rz().post(`/payments/${paymentId}/capture`, {
//           amount: p.amount,
//           currency: p.currency,
//         }));
//     } catch (e) {
//       throw rzError(
//         e,
//         "Could not confirm the payment with Razorpay yet. If money was deducted, it will be applied automatically.",
//       );
//     }
//     if (
//       p.order_id !== orderId ||
//       p.status !== "captured" ||
//       p.amount !== pay.amount
//     )
//       throw ApiError.badRequest(
//         "Payment is not completed yet. If money was deducted, your plan will be activated automatically.",
//       );
//     return activate(orderId, paymentId, p.method);
//   }

//   /** Razorpay -> us (payment.captured / order.paid). Covers the case where the customer closed the tab after paying. */
//   async handleWebhook(rawBody, signature) {
//     const k = keys();
//     if (
//       !k.webhook ||
//       !signature ||
//       !rawBody ||
//       !safeCompare(hmac(k.webhook, rawBody), signature)
//     )
//       throw ApiError.unauthorized("Invalid signature.");
//     const ev = JSON.parse(rawBody.toString("utf8"));
//     if (!["payment.captured", "order.paid"].includes(ev.event))
//       return { handled: false };
//     const p = ev.payload?.payment?.entity;
//     if (!p?.order_id || !p?.id) return { handled: false };
//     const pay = await Payment.findOne({ orderId: p.order_id });
//     if (!pay || pay.amount !== p.amount || p.status !== "captured")
//       return { handled: false };
//     return { handled: true, ...(await activate(p.order_id, p.id, p.method)) };
//   }
// }

// module.exports = { RazorpayBillingProvider, nextExpiry, hmac };

const crypto = require("crypto");
const axios = require("axios");
const { Organization, Payment } = require("../../models");
const orgCache = require("../org/orgCache");
const ApiError = require("../../utils/ApiError");
const safeCompare = require("../../utils/safeCompare");
const logger = require("../../utils/logger");
const { BUYABLE, planPrice } = require("../../config/billingPlans");

const API = "https://api.razorpay.com/v1";
const keys = () => ({
  id: process.env.RAZORPAY_KEY_ID || "",
  secret: process.env.RAZORPAY_KEY_SECRET || "",
  webhook: process.env.RAZORPAY_WEBHOOK_SECRET || "",
});
const hmac = (secret, body) =>
  crypto.createHmac("sha256", secret).update(body).digest("hex");
const rz = () => {
  const k = keys();
  return axios.create({
    baseURL: API,
    auth: { username: k.id, password: k.secret },
    timeout: 20000,
  });
};
const rzError = (e, fallback) => {
  if (e?.response?.status === 401) {
    logger.error(
      "[billing] Razorpay rejected our API keys (401). Check RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET: same mode (test/live), no quotes or spaces, then restart.",
    );
    return ApiError.badRequest(
      "Online payment is not set up correctly on the server (Razorpay keys rejected). Please contact support.",
    );
  }
  return ApiError.badRequest(e?.response?.data?.error?.description || fallback);
};

/** Extends an existing active period of the same plan, otherwise starts from now. */
function nextExpiry(org, plan, months, now = new Date()) {
  const same =
    org.plan === plan && org.planExpiresAt && new Date(org.planExpiresAt) > now;
  const d = new Date(same ? org.planExpiresAt : now);
  d.setMonth(d.getMonth() + months);
  return d;
}

/** Marks the payment paid exactly once (atomic) and switches the plan. Safe to call from verify AND webhook. */
async function activate(orderId, paymentId, method) {
  const pay = await Payment.findOneAndUpdate(
    { orderId, status: { $ne: "paid" } },
    { $set: { status: "paid", paymentId, method, paidAt: new Date() } },
    { new: true },
  );
  if (!pay) return { already: true };
  const org = await Organization.findById(pay.orgId).lean();
  if (!org) return { already: false, missingOrg: true };
  const expires = nextExpiry(org, pay.plan, pay.months);
  await Organization.updateOne(
    { _id: org._id },
    {
      $set: {
        plan: pay.plan,
        planExpiresAt: expires,
        "billing.provider": "razorpay",
        "billing.status": "active",
        "billing.currentPeriodEnd": expires,
      },
    },
  );
  orgCache.invalidate(org._id);
  logger.info("[billing] plan activated", {
    orgId: String(org._id),
    plan: pay.plan,
    months: pay.months,
    orderId,
  });
  return { already: false, plan: pay.plan, expiresAt: expires };
}

class RazorpayBillingProvider {
  get name() {
    return "razorpay";
  }
  describe() {
    return { provider: "razorpay", paymentsEnabled: true, keyId: keys().id };
  }

  async createCheckout(org, user, { plan, months }) {
    if (!BUYABLE.includes(plan))
      throw ApiError.badRequest(
        "This plan cannot be bought online. Please contact support.",
      );
    const m = months === 12 ? 12 : 1;
    const rupees = planPrice(plan, m);
    if (!rupees)
      throw ApiError.badRequest(
        "This plan or billing period is not available right now.",
      );
    const amount = Math.round(rupees * 100);
    let order;
    try {
      ({ data: order } = await rz().post("/orders", {
        amount,
        currency: "INR",
        receipt: `ba_${String(org._id).slice(-12)}_${Date.now().toString(36)}`,
        notes: { orgId: String(org._id), plan, months: String(m) },
      }));
    } catch (e) {
      logger.error("[billing] order failed", {
        err: e?.response?.data || e.message,
      });
      throw rzError(e, "Could not start the payment. Please try again.");
    }
    await Payment.create({
      orgId: org._id,
      userId: user._id,
      plan,
      months: m,
      amount,
      orderId: order.id,
    });
    return {
      keyId: keys().id,
      orderId: order.id,
      amount,
      currency: "INR",
      name: process.env.PRODUCT_NAME || "BulkAutopilot",
      description: `${plan[0].toUpperCase()}${plan.slice(1)} plan, ${m === 12 ? "1 year" : "1 month"}`,
      prefill: { name: user.name, email: user.email },
    };
  }

  /** Browser says "paid": check the signature, then ask Razorpay itself whether the payment is really captured. */
  async verify(org, { orderId, paymentId, signature }) {
    const k = keys();
    if (!safeCompare(hmac(k.secret, `${orderId}|${paymentId}`), signature))
      throw ApiError.badRequest("Payment signature is invalid.");
    const pay = await Payment.findOne({ orderId, orgId: org._id });
    if (!pay) throw ApiError.notFound("Payment order not found.");
    if (pay.status === "paid") return { already: true, plan: pay.plan };
    let p;
    try {
      ({ data: p } = await rz().get(`/payments/${paymentId}`));
      if (p.status === "authorized")
        ({ data: p } = await rz().post(`/payments/${paymentId}/capture`, {
          amount: p.amount,
          currency: p.currency,
        }));
    } catch (e) {
      throw rzError(
        e,
        "Could not confirm the payment with Razorpay yet. If money was deducted, it will be applied automatically.",
      );
    }
    if (
      p.order_id !== orderId ||
      p.status !== "captured" ||
      p.amount !== pay.amount
    )
      throw ApiError.badRequest(
        "Payment is not completed yet. If money was deducted, your plan will be activated automatically.",
      );
    return activate(orderId, paymentId, p.method);
  }

  /** Razorpay -> us (payment.captured / order.paid). Covers the case where the customer closed the tab after paying. */
  async handleWebhook(rawBody, signature) {
    const k = keys();
    if (
      !k.webhook ||
      !signature ||
      !rawBody ||
      !safeCompare(hmac(k.webhook, rawBody), signature)
    )
      throw ApiError.unauthorized("Invalid signature.");
    const ev = JSON.parse(rawBody.toString("utf8"));
    if (!["payment.captured", "order.paid"].includes(ev.event))
      return { handled: false };
    const p = ev.payload?.payment?.entity;
    if (!p?.order_id || !p?.id) return { handled: false };
    const pay = await Payment.findOne({ orderId: p.order_id });
    if (!pay || pay.amount !== p.amount || p.status !== "captured")
      return { handled: false };
    return { handled: true, ...(await activate(p.order_id, p.id, p.method)) };
  }
}

module.exports = { RazorpayBillingProvider, nextExpiry, hmac };
