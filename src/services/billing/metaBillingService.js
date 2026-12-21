/**
 * Real billing data straight from the customer's OWN Meta account (their token, their WABA):
 *  - payment method attached?  -> WABA field `primary_funding_id` (absent = no payment method, paid messages cannot be sent)
 *  - actual charges            -> WABA edge `pricing_analytics` (VOLUME + COST by pricing category)
 * Never throws: a Meta problem is returned as `error` text so the dashboard still loads.
 */
const numberService = require("../whatsapp/numberService");
const { graph } = require("../whatsapp/metaClient");
const { range } = require("../dashboard/dashboardService");

const DAY = 86400;
const TTL = 2 * 60 * 1000;
const cache = new Map();

const metaMsg = (e) =>
  e?.response?.data?.error?.message || e?.message || "Could not reach Meta.";

function categoryOf(raw) {
  const c = String(raw || "").toUpperCase();
  if (c.startsWith("MARKETING") || c.startsWith("GROUP_MARKETING"))
    return "marketing";
  if (c.includes("UTILITY")) return "utility";
  if (c.startsWith("AUTHENTICATION")) return "authentication";
  if (c.includes("SERVICE")) return "service";
  return "other";
}

/** Flattens whatever nesting Meta returns (`data[].data_points[]`) and sums volume/cost per category. */
function aggregate(payload) {
  const points = [];
  const walk = (x) => {
    if (Array.isArray(x)) return x.forEach(walk);
    if (!x || typeof x !== "object") return;
    if (Array.isArray(x.data_points)) points.push(...x.data_points);
    else Object.values(x).forEach(walk);
  };
  walk(payload);
  const cats = {};
  let totalCost = 0;
  for (const p of points) {
    const k = categoryOf(p.pricing_category);
    const c = (cats[k] = cats[k] || { volume: 0, cost: 0, freeVolume: 0 });
    const vol = Number(p.volume) || 0;
    const cost = Number(p.cost) || 0;
    c.volume += vol;
    c.cost = Math.round((c.cost + cost) * 10000) / 10000;
    if (p.pricing_type && String(p.pricing_type).toUpperCase() !== "REGULAR")
      c.freeVolume += vol;
    totalCost += cost;
  }
  return {
    categories: cats,
    totalCost: Math.round(totalCost * 100) / 100,
    points: points.length,
  };
}

async function wabaInfo(wabaId, token) {
  try {
    const w = await graph("GET", `/${wabaId}`, {
      token,
      params: { fields: "id,currency,primary_funding_id" },
    });
    return {
      wabaId,
      attached: !!w.primary_funding_id,
      currency: w.currency || null,
      error: null,
    };
  } catch (e) {
    return { wabaId, attached: null, currency: null, error: metaMsg(e) };
  }
}

async function wabaUsage(wabaId, token, startUnix, endUnix) {
  const params = (end) => ({
    start: startUnix,
    end,
    granularity: "DAILY",
    metric_types: JSON.stringify(["VOLUME", "COST"]),
    dimensions: JSON.stringify(["PRICING_CATEGORY", "PRICING_TYPE"]),
  });
  try {
    return {
      ok: true,
      ...aggregate(
        await graph("GET", `/${wabaId}/pricing_analytics`, {
          token,
          params: params(endUnix),
          timeout: 30000,
        }),
      ),
    };
  } catch (e1) {
    try {
      // some accounts want day-aligned timestamps
      return {
        ok: true,
        ...aggregate(
          await graph("GET", `/${wabaId}/pricing_analytics`, {
            token,
            params: params(Math.floor(endUnix / DAY) * DAY + DAY),
            timeout: 30000,
          }),
        ),
      };
    } catch (e2) {
      return { ok: false, error: metaMsg(e2) };
    }
  }
}

async function get(org, { from, to, light, fresh } = {}) {
  const r = range({ from, to });
  const key = `${org._id}|${r.fromDay}|${r.toDay}|${light ? 1 : 0}`;
  const hit = cache.get(key);
  if (!fresh && hit && hit.exp > Date.now()) return hit.data;

  const numbers = (await numberService.getConnectedNumbers(org._id))
    .filter((n) => n.status === "connected")
    .slice(0, 5);
  const wabas = [...new Set(numbers.map((n) => n.wabaId))].slice(0, 3);
  const out = {
    source: "meta",
    range: { from: r.fromDay, to: r.toDay },
    connected: wabas.length > 0,
    currency: null,
    paymentMethod: { attached: null, wabas: [] },
    usage: { available: false, categories: {}, totalCost: 0, error: null },
  };

  if (wabas.length) {
    const creds = [];
    for (const w of wabas) {
      const n = numbers.find((x) => x.wabaId === w);
      const c = await numberService.getCredentials(n._id, org._id);
      if (c?.token) creds.push({ wabaId: w, token: c.token });
    }
    const infos = await Promise.all(
      creds.map((c) => wabaInfo(c.wabaId, c.token)),
    );
    out.paymentMethod.wabas = infos;
    out.currency = infos.find((i) => i.currency)?.currency || "INR";
    const known = infos.filter((i) => i.attached !== null);
    out.paymentMethod.attached = known.length
      ? known.every((i) => i.attached)
      : null;

    if (!light) {
      const startUnix = Math.floor(r.start.getTime() / 1000 / DAY) * DAY;
      const endUnix = Math.min(
        Math.floor(Date.now() / 1000),
        Math.floor(r.end.getTime() / 1000) + DAY - 1,
      );
      const res = await Promise.all(
        creds.map((c) => wabaUsage(c.wabaId, c.token, startUnix, endUnix)),
      );
      const okRes = res.filter((x) => x.ok);
      if (okRes.length) {
        for (const x of okRes) {
          for (const [k, v] of Object.entries(x.categories)) {
            const c = (out.usage.categories[k] = out.usage.categories[k] || {
              volume: 0,
              cost: 0,
              freeVolume: 0,
            });
            c.volume += v.volume;
            c.cost = Math.round((c.cost + v.cost) * 10000) / 10000;
            c.freeVolume += v.freeVolume;
          }
          out.usage.totalCost =
            Math.round((out.usage.totalCost + x.totalCost) * 100) / 100;
        }
        out.usage.available = true;
      } else
        out.usage.error =
          res.find((x) => x.error)?.error ||
          "Meta did not return billing data.";
    }
  }
  cache.set(key, { exp: Date.now() + TTL, data: out });
  if (cache.size > 500)
    for (const [k, v] of cache) if (v.exp < Date.now()) cache.delete(k);
  return out;
}

module.exports = { get, aggregate, categoryOf };
