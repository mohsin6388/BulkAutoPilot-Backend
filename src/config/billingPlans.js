/**
 * Prices of OUR plans (what a customer pays us through Razorpay), in INR, from .env. Nothing is invented here:
 * a plan can be bought only when its price is set. Examples:
 *   STARTER_PRICE_INR=999            (per month)
 *   STARTER_PRICE_INR_YEARLY=9999    (optional, per year)
 *   GROWTH_PRICE_INR=2999
 * Enterprise has no self-serve price (contact sales) unless you set ENTERPRISE_PRICE_INR.
 */
const { getPlan } = require("./plans");

const BUYABLE = ["starter", "growth", "enterprise"];
const price = (name) => {
  const raw = process.env[name];
  if (raw === undefined || String(raw).trim() === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
};

function planPrice(code, months) {
  const P = String(code).toUpperCase();
  return months === 12
    ? price(`${P}_PRICE_INR_YEARLY`)
    : price(`${P}_PRICE_INR`);
}

function catalog() {
  return BUYABLE.map((code) => {
    const plan = getPlan(code);
    const monthly = planPrice(code, 1);
    const yearly = planPrice(code, 12);
    return {
      code,
      name: plan.name,
      limits: plan.limits,
      price: { monthly, yearly },
      purchasable: monthly != null || yearly != null,
    };
  });
}

module.exports = { BUYABLE, planPrice, catalog };
