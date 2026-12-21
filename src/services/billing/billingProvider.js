/**
 * Billing boundary. Razorpay (razorpayProvider.js) is active when its keys are in .env, otherwise NullBillingProvider (no payments).
 * Nothing in the sending path depends on a provider: plan changes only write org.plan / org.planExpiresAt
 * (done today by scripts/setPlan.js, later by a Razorpay webhook handler).
 */
class NullBillingProvider {
  get name() {
    return "none";
  }
  async createCheckout() {
    throw Object.assign(new Error("Payments are not enabled yet."), {
      statusCode: 501,
      isOperational: true,
    });
  }
  async cancelSubscription() {
    throw Object.assign(new Error("Payments are not enabled yet."), {
      statusCode: 501,
      isOperational: true,
    });
  }
  async handleWebhook() {
    return { handled: false };
  }
  describe() {
    return { provider: "none", paymentsEnabled: false };
  }
}
let override = null;
/** Razorpay is used automatically when RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET are set; otherwise payments stay off. */
function getBillingProvider() {
  if (override) return override;
  if (process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET) {
    const { RazorpayBillingProvider } = require("./razorpayProvider");
    return (getBillingProvider.rz =
      getBillingProvider.rz || new RazorpayBillingProvider());
  }
  return (getBillingProvider.none =
    getBillingProvider.none || new NullBillingProvider());
}
module.exports = {
  NullBillingProvider,
  getBillingProvider,
  setBillingProvider: (p) => {
    override = p;
  },
};
