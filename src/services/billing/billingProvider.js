/**
 * Billing boundary. There are NO payments in this version.
 * A future Razorpay integration implements this interface and replaces NullBillingProvider in `getBillingProvider()`.
 * Nothing in the sending path depends on a provider: plan changes only write org.plan / org.planExpiresAt
 * (done today by scripts/setPlan.js, later by a Razorpay webhook handler).
 */
class NullBillingProvider {
  get name() { return "none"; }
  async createCheckout() { throw Object.assign(new Error("Payments are not enabled yet."), { statusCode: 501, isOperational: true }); }
  async cancelSubscription() { throw Object.assign(new Error("Payments are not enabled yet."), { statusCode: 501, isOperational: true }); }
  async handleWebhook() { return { handled: false }; }
  describe() { return { provider: "none", paymentsEnabled: false }; }
}
let provider = new NullBillingProvider();
module.exports = { NullBillingProvider, getBillingProvider: () => provider, setBillingProvider: (p) => { provider = p; } };
