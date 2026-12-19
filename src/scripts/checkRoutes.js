/** Loads the app WITHOUT a database and prints every registered route. Fails if a router file cannot be loaded. */
process.env.NODE_ENV = process.env.NODE_ENV || "test";
const createApp = require("../app");

const app = createApp();
const out = [];
function walk(stack, prefix = "") {
  for (const layer of stack) {
    if (layer.route) {
      const methods = Object.keys(layer.route.methods).map((m) => m.toUpperCase()).join(",");
      out.push(`${methods.padEnd(7)} ${prefix}${layer.route.path === "/" ? "" : layer.route.path}`);
    } else if (layer.name === "router" && layer.handle?.stack) {
      const src = layer.regexp.source;
      const m = src.startsWith("^\\/?(?=") ? "" : src.replace("^\\/", "/").replace("\\/?(?=\\/|$)", "").replace(/\\\//g, "/").replace(/\(\?:\(\[\^\/\]\+\?\)\)/g, ":param");
      walk(layer.handle.stack, prefix + (m === "/" ? "" : m));
    }
  }
}
walk(app._router.stack);
console.log(out.join("\n"));
console.log(`\n${out.length} routes registered.`);
process.exit(0);
