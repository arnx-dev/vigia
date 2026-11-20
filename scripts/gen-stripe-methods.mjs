// Rebuilds sdk.methods in vendors/stripe.yaml from the Stripe Node SDK's own resource files.
// Reads the files as text; runs none of them. Several SDK versions can be given: names add up.
//   node scripts/gen-stripe-methods.mjs <path-to-stripe-package> [<another-version> ...]
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseDocument } from "yaml";

const dirs = process.argv.slice(2);
if (dirs.length === 0) throw new Error("usage: node scripts/gen-stripe-methods.mjs <stripe-package-dir> ...");

const lower = (s) => (/^[A-Z]{2,}/.test(s) ? s.toLowerCase() : s[0].toLowerCase() + s.slice(1));
const methods = new Map();

function read(dir, chain) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) read(join(dir, e.name), [...chain, lower(e.name)]);
    else if (e.name.endsWith(".js")) file(join(dir, e.name), [...chain, lower(e.name.slice(0, -3))]);
  }
}

function file(path, chain) {
  const text = readFileSync(path, "utf8");
  const add = (name, method, raw) => {
    const p = raw.replace(/\$\{[^}]*\}/g, ":id").replace(/\{[^}]*\}/g, ":id");
    if (/^\/v\d+\//.test(p)) methods.set([...chain, name].join("."), `${method} ${p}`);
  };
  // older SDKs: `name: stripeMethod({ method: 'POST', fullPath: '/v1/x/{id}' })`
  for (const m of text.matchAll(/(\w+):\s*stripeMethod\(\{\s*method:\s*'(\w+)',\s*fullPath:\s*'([^']+)'/g)) add(m[1], m[2], m[3]);
  // newer SDKs: `name(id, params, options) { return this._makeRequest('POST', `/v1/x/${...}`, ...`
  for (const m of text.matchAll(/^\s{4}(\w+)\([^)]*\)\s*\{\s*return this\._makeRequest\('(\w+)',\s*['`]([^'`]+)['`]/gm)) add(m[1], m[2], m[3]);
}

for (const d of dirs) read(join(d, "cjs", "resources"), []);
if (methods.size < 100) throw new Error(`only ${methods.size} methods found: wrong directory?`);

const target = fileURLToPath(new URL("../vendors/stripe.yaml", import.meta.url));
const doc = parseDocument(readFileSync(target, "utf8"));
// Object names as the changelog writes them ("Checkout.Session", "PaymentIntent") -> that resource's paths.
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const single = (s) => (/ies$/.test(s) ? s.slice(0, -3) + "y" : /(ss|us|is)$/.test(s) ? s : /(sses|xes)$/.test(s) ? s.slice(0, -2) : s.replace(/s$/, ""));
const objects = new Map();
for (const [chain, ep] of methods) {
  const parts = chain.split(".").slice(0, -1);
  if (parts.length === 0 || parts[0] === "testHelpers") continue;
  const name = [...parts.slice(0, -1).map(cap), single(cap(parts[parts.length - 1]))].join(".");
  const path = ep.split(" ")[1];
  if (!objects.has(name)) objects.set(name, new Set());
  objects.get(name).add(path);
}
const prose = { "Checkout Sessions": ["/v1/checkout/sessions"], PaymentIntents: ["/v1/payment_intents"], Customers: ["/v1/customers"], Charges: ["/v1/charges"] };
const resources = { ...prose };
for (const [name, paths] of [...objects].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) resources[name] = [...paths].sort();
doc.setIn(["resources"], resources);
doc.setIn(["sdk", "methods"], Object.fromEntries([...methods].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))));
writeFileSync(target, doc.toString({ lineWidth: 0 }));
console.log(`${methods.size} methods written to vendors/stripe.yaml`);
