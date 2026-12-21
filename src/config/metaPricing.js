/**
 * Meta (WhatsApp Business Platform) per-message rates for messages to Indian numbers, INR, before GST.
 * Meta bills these DIRECTLY to each customer's own WhatsApp Business account, so we only show them (never charge them).
 * Rates change: override from .env without touching code:
 *   META_RATE_MARKETING_INR, META_RATE_UTILITY_INR, META_RATE_AUTHENTICATION_INR, META_RATE_SERVICE_INR,
 *   META_GST_PERCENT, META_RATES_AS_OF
 */
const num = (name, d) => {
  const raw = process.env[name];
  if (raw === undefined || String(raw).trim() === "") return d;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : d;
};

function metaPricing() {
  return {
    currency: "INR",
    asOf: String(process.env.META_RATES_AS_OF || "Dec 2026"),
    gstPercent: num("META_GST_PERCENT", 18),
    rates: {
      marketing: num("META_RATE_MARKETING_INR", 0.8631),
      utility: num("META_RATE_UTILITY_INR", 0.115),
      authentication: num("META_RATE_AUTHENTICATION_INR", 0.115),
      service: num("META_RATE_SERVICE_INR", 0),
    },
  };
}

/** Price a usage object { marketing, utility, authentication, service } (message counts). */
function priceUsage(usage) {
  const p = metaPricing();
  const lines = Object.keys(p.rates).map((k) => {
    const count = Number(usage?.[k]) || 0;
    return {
      key: k,
      count,
      rate: p.rates[k],
      cost: Math.round(count * p.rates[k] * 100) / 100,
    };
  });
  const subtotal =
    Math.round(lines.reduce((s, l) => s + l.cost, 0) * 100) / 100;
  const gst = Math.round(subtotal * p.gstPercent) / 100;
  return {
    ...p,
    usage: lines,
    estimatedCost: subtotal,
    estimatedGst: gst,
    estimatedTotal: Math.round((subtotal + gst) * 100) / 100,
  };
}

module.exports = { metaPricing, priceUsage };
