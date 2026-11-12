import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import ts from "typescript";
import { normalizePath, parseEndpoint } from "./paths.js";
import type { CallSite, Vendor } from "./types.js";

const EXT = /\.(ts|tsx|js|jsx|mjs|cjs|mts|cts)$/;
const SKIP_DIRS = new Set(["node_modules", "dist", ".git", ".arnx", ".vigia"]);
const HTTP_VERBS = new Set(["get", "post", "put", "patch", "delete"]);

function skippedPath(rel: string): boolean {
  const segs = rel.split("/");
  for (let i = 0; i < segs.length; i++) {
    if (i < segs.length - 1 && SKIP_DIRS.has(segs[i])) return true;
    if (i < segs.length - 2 && segs[i] === "tests" && segs[i + 1] === "arnx") return true;
  }
  return false;
}

function walk(root: string, dir: string, out: string[]): void {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, e.name);
    const rel = relative(root, full).split(sep).join("/");
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name) || /(^|\/)tests\/arnx$/.test(rel)) continue;
      walk(root, full, out);
    } else if (e.isFile() && EXT.test(e.name)) {
      out.push(rel);
    }
  }
}

function hostOf(resolved: string): string | null {
  if (!/^https?:\/\//i.test(resolved)) return null;
  const authority = resolved.replace(/^https?:\/\//i, "").split(/[/?#]/)[0];
  if (authority.includes("${")) return null;
  const hostPort = authority.slice(authority.lastIndexOf("@") + 1);
  return hostPort.replace(/:\d*$/, "").toLowerCase();
}

/** Strips `as`, `satisfies`, `<T>x`, `!` and parentheses, repeatedly. */
function unwrap(e: ts.Expression): ts.Expression {
  for (;;) {
    if (
      ts.isAsExpression(e) ||
      ts.isSatisfiesExpression(e) ||
      ts.isTypeAssertionExpression(e) ||
      ts.isNonNullExpression(e) ||
      ts.isParenthesizedExpression(e)
    ) {
      e = e.expression;
    } else return e;
  }
}

function strLit(e: ts.Expression): ts.StringLiteral | ts.NoSubstitutionTemplateLiteral | null {
  const u = unwrap(e);
  return ts.isStringLiteral(u) || ts.isNoSubstitutionTemplateLiteral(u) ? u : null;
}

/** Leaf values whose content cannot hide a property name we care about. */
function isLeaf(e: ts.Expression): boolean {
  return (
    ts.isStringLiteralLike(e) ||
    ts.isTemplateExpression(e) ||
    ts.isNumericLiteral(e) ||
    ts.isBigIntLiteral(e) ||
    e.kind === ts.SyntaxKind.TrueKeyword ||
    e.kind === ts.SyntaxKind.FalseKeyword ||
    e.kind === ts.SyntaxKind.NullKeyword
  );
}

/**
 * Collects property names at any depth of literal arguments; null when anything could
 * pass keys we cannot see (spread, non-literal argument, call with non-literal arguments).
 */
function argKeysOf(
  sf: ts.SourceFile,
  args: readonly ts.Expression[],
  skip: ts.Node | null,
): { argKeys: string[] | null; keyLines?: Record<string, number> } {
  const keyLines: Record<string, number> = Object.create(null);
  const addKey = (name: string, node: ts.Node) => {
    const line = lineOf(sf, node);
    if (!Object.hasOwn(keyLines, name) || line < keyLines[name]) keyLines[name] = line;
  };
  const walk = (raw: ts.Expression, top: boolean): boolean => {
    const e = unwrap(raw);
    if (isLeaf(e)) return true;
    if (ts.isArrayLiteralExpression(e)) return e.elements.every((x) => !ts.isSpreadElement(x) && walk(x, false));
    if (ts.isObjectLiteralExpression(e)) {
      for (const p of e.properties) {
        if (ts.isSpreadAssignment(p)) return false;
        if (ts.isShorthandPropertyAssignment(p)) {
          addKey(p.name.text, p.name);
          continue;
        }
        const n = p.name;
        if (n && (ts.isIdentifier(n) || ts.isStringLiteralLike(n) || ts.isNumericLiteral(n))) addKey(n.text, n);
        else return false; // computed key
        if (ts.isPropertyAssignment(p) && !walk(p.initializer, false)) return false;
      }
      return true;
    }
    if (top) return false;
    // Nested values: names and member reads cannot add keys here; calls are walked.
    if (ts.isIdentifier(e) || ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e)) return true;
    if (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) return true;
    if (ts.isCallExpression(e)) return e.arguments.every((x) => ts.isArrowFunction(unwrap(x)) || ts.isFunctionExpression(unwrap(x)) || walk(x, true));
    return false;
  };
  for (const a of args) {
    if (a === skip) continue;
    if (!walk(a, true)) return { argKeys: null };
  }
  return { argKeys: Object.keys(keyLines), keyLines };
}

function lineOf(sf: ts.SourceFile, node: ts.Node): number {
  return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
}

function endLineOf(sf: ts.SourceFile, node: ts.Node): number {
  return sf.getLineAndCharacterOfPosition(node.getEnd()).line + 1;
}

function snippetOf(sf: ts.SourceFile, line: number): string {
  return (sf.text.split("\n")[line - 1] ?? "").trim().slice(0, 200);
}

function constStrings(sf: ts.SourceFile): Map<string, string> {
  const m = new Map<string, string>();
  const visit = (n: ts.Node): void => {
    if (
      ts.isVariableDeclaration(n) &&
      ts.isIdentifier(n.name) &&
      n.initializer &&
      ts.isVariableDeclarationList(n.parent) &&
      n.parent.flags & ts.NodeFlags.Const &&
      strLit(n.initializer)
    ) {
      m.set(n.name.text, strLit(n.initializer)!.text);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return m;
}

function constTemplates(sf: ts.SourceFile, consts: Map<string, string>): Map<string, string> {
  const m = new Map(consts);
  const visit = (n: ts.Node): void => {
    if (
      ts.isVariableDeclaration(n) &&
      ts.isIdentifier(n.name) &&
      n.initializer &&
      ts.isTemplateExpression(n.initializer) &&
      ts.isVariableDeclarationList(n.parent) &&
      n.parent.flags & ts.NodeFlags.Const
    ) {
      m.set(n.name.text, templateText(n.initializer, consts, sf));
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return m;
}

function templateText(t: ts.TemplateExpression, consts: Map<string, string>, sf: ts.SourceFile): string {
  let s = t.head.text;
  for (const span of t.templateSpans) {
    const e = span.expression;
    if (ts.isIdentifier(e) && consts.has(e.text)) s += consts.get(e.text)!;
    else s += "${" + e.getText(sf) + "}";
    s += span.literal.text;
  }
  return s;
}

function resolveArg(raw: ts.Expression, consts: Map<string, string>, tmpls: Map<string, string>, sf: ts.SourceFile): string | null {
  const arg = unwrap(raw);
  if (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg)) return arg.text;
  if (ts.isTemplateExpression(arg)) return templateText(arg, consts, sf);
  if (ts.isIdentifier(arg)) return tmpls.get(arg.text) ?? null;
  return null;
}

function propName(p: ts.PropertyAssignment): string | null {
  const n = p.name;
  if (ts.isIdentifier(n) || ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return n.text;
  return null;
}

function methodFor(call: ts.CallExpression | ts.NewExpression): string {
  const callee = call.expression;
  if (ts.isIdentifier(callee) && callee.text === "fetch") {
    const raw = call.arguments?.[1];
    if (!raw) return "GET";
    const opts = unwrap(raw);
    if (!ts.isObjectLiteralExpression(opts)) return "*"; // init we cannot read
    // Later properties win: a spread or a non-literal method after a literal one makes it unknown.
    let method = "GET";
    for (const p of opts.properties) {
      if (ts.isSpreadAssignment(p)) method = "*";
      else if (p.name && ts.isComputedPropertyName(p.name)) method = "*";
      else if (ts.isShorthandPropertyAssignment(p) && p.name.text === "method") method = "*";
      else if (ts.isPropertyAssignment(p) && propName(p) === "method") method = strLit(p.initializer)?.text.toUpperCase() ?? "*";
    }
    return method;
  }
  // `<any>.get|post|put|patch|delete(url)`: axios and most HTTP clients.
  if (ts.isPropertyAccessExpression(callee) && HTTP_VERBS.has(callee.name.text)) {
    return callee.name.text.toUpperCase();
  }
  return "*";
}

function chainOf(e: ts.Expression): { root: string; chain: string } | null {
  const parts: string[] = [];
  let cur: ts.Expression = e;
  while (ts.isPropertyAccessExpression(cur)) {
    parts.unshift(cur.name.text);
    cur = cur.expression;
  }
  if (!ts.isIdentifier(cur) || parts.length === 0) return null;
  return { root: cur.text, chain: parts.join(".") };
}

export function inventory(root: string, vendors: Vendor[], files?: string[]): CallSite[] {
  const rels: string[] = [];
  if (files) {
    const seen = new Set<string>();
    for (const f of files) {
      const rel = relative(root, resolve(root, f)).split(sep).join("/");
      if (rel === ".." || rel.startsWith("../") || seen.has(rel)) continue;
      if (!EXT.test(rel) || skippedPath(rel)) continue;
      seen.add(rel);
      rels.push(rel);
    }
  } else {
    walk(root, root, rels);
  }
  const out: CallSite[] = [];
  for (const rel of rels) {
    let text: string;
    try {
      text = readFileSync(join(root, rel), "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw e;
    }
    scanFile(rel, text, vendors, out);
  }
  out.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line));
  return out;
}

function scanFile(rel: string, text: string, vendors: Vendor[], out: CallSite[]): void {
  const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true, /\.tsx$/.test(rel) ? ts.ScriptKind.TSX : undefined);
  const consts = constStrings(sf);
  const tmpls = constTemplates(sf, consts);

  // local binding name -> vendor, for sdk constructors
  const ctorVendor = new Map<string, Vendor>();
  const pkgVendor = (pkg: string): Vendor | undefined => vendors.find((v) => v.sdk?.package === pkg);
  const collect = (n: ts.Node): void => {
    if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier)) {
      const v = pkgVendor(n.moduleSpecifier.text);
      const clause = n.importClause;
      if (v && clause) {
        if (clause.name) ctorVendor.set(clause.name.text, v);
        if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
          for (const el of clause.namedBindings.elements) ctorVendor.set(el.name.text, v);
        }
      }
    }
    if (ts.isVariableDeclaration(n) && n.initializer && ts.isCallExpression(n.initializer)) {
      const c = n.initializer;
      if (ts.isIdentifier(c.expression) && c.expression.text === "require" && c.arguments[0] && ts.isStringLiteral(c.arguments[0])) {
        const v = pkgVendor(c.arguments[0].text);
        if (v) {
          if (ts.isIdentifier(n.name)) ctorVendor.set(n.name.text, v);
          else if (ts.isObjectBindingPattern(n.name)) for (const el of n.name.elements) if (ts.isIdentifier(el.name)) ctorVendor.set(el.name.text, v);
        }
      }
    }
    ts.forEachChild(n, collect);
  };
  collect(sf);

  // root identifier -> vendor, from `x = new X(...)`
  const instVendor = new Map<string, Vendor>();
  const collectInst = (n: ts.Node): void => {
    if (
      ts.isVariableDeclaration(n) &&
      ts.isIdentifier(n.name) &&
      n.initializer &&
      ts.isNewExpression(n.initializer) &&
      ts.isIdentifier(n.initializer.expression)
    ) {
      const v = ctorVendor.get(n.initializer.expression.text);
      if (v) instVendor.set(n.name.text, v);
    }
    ts.forEachChild(n, collectInst);
  };
  collectInst(sf);

  const add = (node: ts.Node, end: ts.Node, s: Omit<CallSite, "file" | "line" | "endLine" | "snippet">): void => {
    const line = lineOf(sf, node);
    out.push({ ...s, file: rel, line, endLine: endLineOf(sf, end), snippet: snippetOf(sf, line) });
  };

  const visit = (n: ts.Node): void => {
    if (ts.isCallExpression(n) || ts.isNewExpression(n)) {
      // url sites
      for (const arg of n.arguments ?? []) {
        const resolved = resolveArg(arg, consts, tmpls, sf);
        if (resolved === null) continue;
        const host = hostOf(resolved);
        const v = host === null ? undefined : vendors.find((x) => x.hosts.some((h) => h.toLowerCase() === host));
        if (v) add(arg, n, { vendor: v.id, via: "url", method: methodFor(n), path: normalizePath(resolved), ...argKeysOf(sf, n.arguments ?? [], arg) });
      }
      // version pin in constructor options
      if (ts.isNewExpression(n) && ts.isIdentifier(n.expression)) {
        const v = ctorVendor.get(n.expression.text);
        const opts = n.arguments?.[1];
        if (v?.versionPin && opts && ts.isObjectLiteralExpression(opts)) {
          for (const p of opts.properties) {
            const lit = ts.isPropertyAssignment(p) ? strLit(p.initializer) : null;
            if (ts.isPropertyAssignment(p) && propName(p) === v.versionPin.property && lit) {
              add(p.initializer, p.initializer, { vendor: v.id, via: "version", method: "*", path: null, argKeys: null, version: lit.text });
            }
          }
        }
      }
      // sdk calls
      if (ts.isCallExpression(n)) {
        const c = chainOf(n.expression);
        const v = c && instVendor.get(c.root);
        const mapped = c && v?.sdk?.methods[c.chain];
        const ep = mapped ? parseEndpoint(mapped) : null;
        if (c && v && ep) add(n, n, { vendor: v.id, via: "sdk", method: ep.method, path: ep.path, ...argKeysOf(sf, n.arguments, null), sdkMethod: c.chain });
      }
    }
    // header-style version pins
    if (ts.isPropertyAssignment(n) && strLit(n.initializer)) {
      const lit = strLit(n.initializer)!;
      const key = propName(n);
      if (key !== null) {
        for (const v of vendors) {
          if (!v.versionPin || key.toLowerCase() !== v.versionPin.header.toLowerCase()) continue;
          add(n.initializer, n.initializer, { vendor: v.id, via: "version", method: "*", path: null, argKeys: null, version: lit.text });
        }
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
}
