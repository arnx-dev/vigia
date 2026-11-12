import type { Endpoint } from "./types.js";

/** Last key of a field as written: `a.b.c`, `items[].price`, `x[0]` -> `c`, `price`, `x`. */
export function fieldKey(field: string): string {
  const parts = field.replace(/\[\d*\]/g, "").split(".").filter((p) => p !== "");
  return parts[parts.length - 1] ?? field;
}

export function normalizePath(raw: string): string {
  let p = raw.trim().replace(/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*/i, "");
  p = p.split(/[?#]/)[0];
  p = p.replace(/\$\{[^}]*\}/g, "{}");
  const segs = p.split("/").map((s) => {
    if (/^:[A-Za-z_]\w*$/.test(s)) return "{}";
    if (/^\{[^}]*\}$/.test(s)) return "{}";
    if (/^<[^>]*>$/.test(s)) return "{}";
    return s;
  });
  p = segs.join("/");
  if (p.length > 1) p = p.replace(/\/+$/, "");
  return p;
}

export function parseEndpoint(s: string): Endpoint | null {
  const t = s.trim();
  const m = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+(\S+)$/i.exec(t);
  if (m) return { method: m[1].toUpperCase(), path: normalizePath(m[2]) };
  if (t.startsWith("/")) return { method: "*", path: normalizePath(t) };
  return null;
}

export function sameEndpoint(a: Endpoint, b: Endpoint): boolean {
  if (a.path !== b.path) return false;
  return a.method === "*" || b.method === "*" || a.method.toUpperCase() === b.method.toUpperCase();
}
