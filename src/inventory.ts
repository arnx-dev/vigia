import { readdirSync, readFileSync } from "node:fs";
import { join, posix, relative, resolve, sep } from "node:path";
import ts from "typescript";
import { normalizePath, parseEndpoint } from "./paths.js";
import type { CallSite, Vendor } from "./types.js";

const EXT = /\.(ts|tsx|js|jsx|mjs|cjs|mts|cts)$/;
const SKIP_DIRS = new Set(["node_modules", "dist", ".git", ".arnx", ".vigia"]);
const HTTP_VERBS = new Set(["get", "post", "put", "patch", "delete"]);
const BASE_KEYS = new Set(["baseURL", "baseUrl", "prefixUrl"]);
/** Webhook event names as vendors write them: `charge.succeeded`, `customer.subscription.deleted`. */
const EVENT_RE = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+){1,5}$/;
/** Import specifiers that point into the project through a path alias. */
const ALIAS_RE = /^(@\/|~\/|#\/?|\$)/;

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

/** `unwrap`, also through `await`. */
function unwrapAwait(e: ts.Expression): ts.Expression {
  for (;;) {
    const u = unwrap(e);
    if (ts.isAwaitExpression(u)) e = u.expression;
    else return u;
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
const objectConsts = new WeakMap<ts.SourceFile, Map<string, ts.ObjectLiteralExpression>>();

/** `const params = { ... }` declarations of a file, by name (names used twice are left out). */
function constObjects(sf: ts.SourceFile): Map<string, ts.ObjectLiteralExpression> {
  let m = objectConsts.get(sf);
  if (m) return m;
  m = new Map();
  const twice = new Set<string>();
  const visit = (n: ts.Node): void => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name)) {
      const init = n.initializer && unwrap(n.initializer);
      const isConst = ts.isVariableDeclarationList(n.parent) && (n.parent.flags & ts.NodeFlags.Const) !== 0;
      if (m!.has(n.name.text) || twice.has(n.name.text) || !isConst || !init || !ts.isObjectLiteralExpression(init)) {
        twice.add(n.name.text);
        m!.delete(n.name.text);
      } else m!.set(n.name.text, init);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  objectConsts.set(sf, m);
  return m;
}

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
    // An argument that is a const object declared in this file is read there.
    if (top && ts.isIdentifier(e) && constObjects(sf).has(e.text)) return walk(constObjects(sf).get(e.text)!, true);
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

/**
 * The text of a string argument: literals, templates, const names and `a + b` joins.
 * Parts that cannot be read stay as `${source}`; null when nothing can be read.
 */
function resolveArg(raw: ts.Expression, consts: Map<string, string>, tmpls: Map<string, string>, sf: ts.SourceFile): string | null {
  const arg = unwrap(raw);
  if (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg)) return arg.text;
  if (ts.isTemplateExpression(arg)) return templateText(arg, tmpls, sf);
  if (ts.isIdentifier(arg)) return tmpls.get(arg.text) ?? null;
  if (ts.isBinaryExpression(arg) && arg.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const l = resolveArg(arg.left, consts, tmpls, sf);
    const r = resolveArg(arg.right, consts, tmpls, sf);
    if (l === null && r === null) return null;
    const hole = (e: ts.Expression) => "${" + unwrap(e).getText(sf) + "}";
    return (l ?? hole(arg.left)) + (r ?? hole(arg.right));
  }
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
    return methodOfInit(opts);
  }
  // `<any>.get|post|put|patch|delete(url)`: axios and most HTTP clients.
  if (ts.isPropertyAccessExpression(callee) && HTTP_VERBS.has(callee.name.text)) {
    return callee.name.text.toUpperCase();
  }
  return "*";
}

/** Later properties win: a spread or a non-literal method after a literal one makes it unknown. */
function methodOfInit(opts: ts.ObjectLiteralExpression): string {
  let method = "GET";
  for (const p of opts.properties) {
    if (ts.isSpreadAssignment(p)) method = "*";
    else if (p.name && ts.isComputedPropertyName(p.name)) method = "*";
    else if (ts.isShorthandPropertyAssignment(p) && p.name.text === "method") method = "*";
    else if (ts.isPropertyAssignment(p) && propName(p) === "method") method = strLit(p.initializer)?.text.toUpperCase() ?? "*";
  }
  return method;
}

/** `a.b.c` -> root `a`, parts [b, c]; the root is whatever the chain starts from. */
function chainOf(e: ts.Expression): { root: ts.Expression; parts: string[] } | null {
  const parts: string[] = [];
  let cur: ts.Expression = e;
  while (ts.isPropertyAccessExpression(cur)) {
    parts.unshift(cur.name.text);
    cur = cur.expression;
  }
  return parts.length === 0 ? null : { root: cur, parts };
}

/** A name a value is kept under in a file: `x`, or `this.x` for a class member. */
function keyOf(e: ts.Expression): string | null {
  const u = unwrap(e);
  if (ts.isIdentifier(u)) return u.text;
  if (ts.isPropertyAccessExpression(u) && u.expression.kind === ts.SyntaxKind.ThisKeyword) return `this.${u.name.text}`;
  return null;
}

function joinUrl(base: string, path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  return base.replace(/\/+$/, "") + "/" + path.replace(/^\/+/, "");
}

/** A function that calls a vendor URL built from one of its parameters. */
interface Wrapper {
  template: string; // URL text holding `hole`
  hole: string; // "${param}"
  pathParam: number;
  method: string; // read from the wrapped call, "*" when it comes from the caller
  methodParam: number | null; // parameter holding the method string
  initParam: number | null; // parameter holding fetch-style options
  vendor: Vendor;
  callers: number; // callers whose path could be read
  own: CallSite; // the wrapped call itself, reported when no caller is read
}

type Binding =
  | { kind: "sdk"; vendor: Vendor }
  | { kind: "factory"; vendor: Vendor }
  | { kind: "http"; base: string }
  | { kind: "wrapper"; w: Wrapper };

interface FileInfo {
  rel: string;
  sf: ts.SourceFile;
  consts: Map<string, string>;
  tmpls: Map<string, string>;
  ctorVendor: Map<string, Vendor>; // local constructor name -> vendor
  bindings: Map<string, Binding>;
  exports: Map<string, string>; // exported name -> local key
  stars: string[]; // `export * from` specifiers
  imports: { local: string; spec: string; name: string }[];
  news: { key: string; ctor: string }[]; // key = new Ctor()
  derived: { key: string; callee: string }[]; // key = callee()
  factories: { key: string; ctors: string[]; keys: string[] }[]; // function returning new Ctor() or a kept client
  wrapped: Set<ts.Node>; // URL arguments owned by a wrapper
  wrappers: Wrapper[];
}

function isLocalSpec(spec: string): boolean {
  return spec.startsWith(".") || ALIAS_RE.test(spec);
}

function requireSpec(e: ts.Expression): string | null {
  if (!ts.isCallExpression(e) || !ts.isIdentifier(e.expression) || e.expression.text !== "require") return null;
  const a = e.arguments[0];
  return a && ts.isStringLiteral(a) ? a.text : null;
}

function isFn(n: ts.Node): n is ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration | ts.MethodDeclaration {
  return ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n);
}

function hasModifier(n: ts.Node, kind: ts.SyntaxKind): boolean {
  return (ts.canHaveModifiers(n) ? ts.getModifiers(n) : undefined)?.some((m) => m.kind === kind) ?? false;
}

function collectFile(rel: string, text: string, vendors: Vendor[]): FileInfo {
  const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true, /\.tsx$/.test(rel) ? ts.ScriptKind.TSX : undefined);
  const consts = constStrings(sf);
  const tmpls = constTemplates(sf, consts);
  const info: FileInfo = {
    rel,
    sf,
    consts,
    tmpls,
    ctorVendor: new Map(),
    bindings: new Map(),
    exports: new Map(),
    stars: [],
    imports: [],
    news: [],
    derived: [],
    factories: [],
    wrapped: new Set(),
    wrappers: [],
  };
  const pkgVendor = (pkg: string): Vendor | undefined => vendors.find((v) => v.sdk?.package === pkg || v.sdk?.aliases?.includes(pkg));
  let anon = 0;

  // A value given a name: `key = <value>`.
  const bind = (key: string, raw: ts.Expression): void => {
    const e = unwrapAwait(raw);
    // `cond ? new Client() : null`, `existing ?? new Client()`
    if (ts.isConditionalExpression(e)) {
      bind(key, e.whenTrue);
      bind(key, e.whenFalse);
      return;
    }
    if (ts.isBinaryExpression(e) && (e.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken || e.operatorToken.kind === ts.SyntaxKind.BarBarToken)) {
      bind(key, e.left);
      bind(key, e.right);
      return;
    }
    if (ts.isNewExpression(e) && ts.isIdentifier(e.expression)) {
      info.news.push({ key, ctor: e.expression.text });
      return;
    }
    if (ts.isCallExpression(e)) {
      if (ts.isIdentifier(e.expression)) info.derived.push({ key, callee: e.expression.text });
      // `axios.create({ baseURL })` and alike
      const callee = e.expression;
      const opts = e.arguments[0] && unwrap(e.arguments[0]);
      if (ts.isPropertyAccessExpression(callee) && (callee.name.text === "create" || callee.name.text === "extend") && opts && ts.isObjectLiteralExpression(opts)) {
        for (const p of opts.properties) {
          if (!ts.isPropertyAssignment(p) || !BASE_KEYS.has(propName(p) ?? "")) continue;
          const base = resolveArg(p.initializer, consts, tmpls, sf);
          if (base !== null && hostOf(base) !== null) info.bindings.set(key, { kind: "http", base });
        }
      }
    }
  };

  const fnReturns = (key: string, fn: ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration | ts.MethodDeclaration): void => {
    const ctors: string[] = [];
    const keys: string[] = [];
    const take = (raw: ts.Expression): void => {
      const e = unwrapAwait(raw);
      if (ts.isNewExpression(e) && ts.isIdentifier(e.expression)) ctors.push(e.expression.text);
      const k = keyOf(e);
      if (k) keys.push(k);
    };
    if (!fn.body) return;
    if (!ts.isBlock(fn.body)) take(fn.body);
    else {
      const visit = (n: ts.Node): void => {
        if (n !== fn && isFn(n)) return;
        if (ts.isReturnStatement(n) && n.expression) take(n.expression);
        ts.forEachChild(n, visit);
      };
      visit(fn.body);
    }
    if (ctors.length > 0 || keys.length > 0) info.factories.push({ key, ctors, keys });
  };

  const exportValue = (name: string, raw: ts.Expression): void => {
    const e = unwrap(raw);
    const k = keyOf(e);
    if (k) {
      info.exports.set(name, k);
      return;
    }
    const key = `<export ${name} ${anon++}>`;
    if (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) fnReturns(key, e);
    else bind(key, e);
    info.exports.set(name, key);
  };

  const visit = (n: ts.Node): void => {
    if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier)) {
      const spec = n.moduleSpecifier.text;
      const v = pkgVendor(spec);
      const clause = n.importClause;
      if (clause) {
        const named = clause.namedBindings && ts.isNamedImports(clause.namedBindings) ? clause.namedBindings.elements : [];
        if (v) {
          if (clause.name) info.ctorVendor.set(clause.name.text, v);
          for (const el of named) info.ctorVendor.set(el.name.text, v);
        } else if (isLocalSpec(spec)) {
          if (clause.name) info.imports.push({ local: clause.name.text, spec, name: "default" });
          for (const el of named) info.imports.push({ local: el.name.text, spec, name: (el.propertyName ?? el.name).text });
        }
      }
    } else if (ts.isExportDeclaration(n)) {
      const spec = n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier) ? n.moduleSpecifier.text : null;
      if (!n.exportClause && spec && isLocalSpec(spec)) info.stars.push(spec);
      if (n.exportClause && ts.isNamedExports(n.exportClause)) {
        for (const el of n.exportClause.elements) {
          const from = (el.propertyName ?? el.name).text;
          if (spec === null) info.exports.set(el.name.text, from);
          else if (isLocalSpec(spec)) {
            const key = `<reexport ${el.name.text} ${anon++}>`;
            info.imports.push({ local: key, spec, name: from });
            info.exports.set(el.name.text, key);
          }
        }
      }
    } else if (ts.isExportAssignment(n) && !n.isExportEquals) {
      exportValue("default", n.expression);
    } else if (ts.isVariableDeclaration(n) && n.initializer) {
      const init = unwrapAwait(n.initializer);
      const exported = ts.isVariableDeclarationList(n.parent) && ts.isVariableStatement(n.parent.parent) && hasModifier(n.parent.parent, ts.SyntaxKind.ExportKeyword);
      // `require("x")` and `require("x").name`
      const direct = requireSpec(init);
      const member = ts.isPropertyAccessExpression(init) ? requireSpec(unwrap(init.expression)) : null;
      const spec = direct ?? member;
      if (spec !== null) {
        const v = pkgVendor(spec);
        const names: { local: string; name: string }[] = [];
        if (ts.isIdentifier(n.name)) names.push({ local: n.name.text, name: member !== null ? (init as ts.PropertyAccessExpression).name.text : "default" });
        else if (ts.isObjectBindingPattern(n.name) && member === null) {
          for (const el of n.name.elements) {
            if (!ts.isIdentifier(el.name)) continue;
            const from = el.propertyName && ts.isIdentifier(el.propertyName) ? el.propertyName.text : el.name.text;
            names.push({ local: el.name.text, name: from });
          }
        }
        for (const x of names) {
          if (v) info.ctorVendor.set(x.local, v);
          else if (isLocalSpec(spec)) info.imports.push({ local: x.local, spec, name: x.name });
        }
      } else if (ts.isIdentifier(n.name)) {
        if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) fnReturns(n.name.text, init);
        else bind(n.name.text, init);
      }
      if (exported && ts.isIdentifier(n.name)) info.exports.set(n.name.text, n.name.text);
    } else if (ts.isFunctionDeclaration(n) && n.name) {
      fnReturns(n.name.text, n);
      if (hasModifier(n, ts.SyntaxKind.ExportKeyword)) {
        info.exports.set(hasModifier(n, ts.SyntaxKind.DefaultKeyword) ? "default" : n.name.text, n.name.text);
      }
    } else if (ts.isMethodDeclaration(n) && ts.isIdentifier(n.name)) {
      fnReturns(`this.${n.name.text}`, n);
    } else if (ts.isPropertyDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) {
      bind(`this.${n.name.text}`, n.initializer);
    } else if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      const left = unwrap(n.left);
      // module.exports = x | { a, b: c } ; exports.a = x ; module.exports.a = x
      const isModuleExports = ts.isPropertyAccessExpression(left) && ts.isIdentifier(left.expression) && left.expression.text === "module" && left.name.text === "exports";
      const exportsMember =
        ts.isPropertyAccessExpression(left) &&
        ((ts.isIdentifier(left.expression) && left.expression.text === "exports") ||
          (ts.isPropertyAccessExpression(left.expression) &&
            ts.isIdentifier(left.expression.expression) &&
            left.expression.expression.text === "module" &&
            left.expression.name.text === "exports"))
          ? left.name.text
          : null;
      const right = unwrap(n.right);
      if (isModuleExports) {
        if (ts.isObjectLiteralExpression(right)) {
          for (const p of right.properties) {
            if (ts.isShorthandPropertyAssignment(p)) info.exports.set(p.name.text, p.name.text);
            else if (ts.isPropertyAssignment(p) && propName(p) !== null) exportValue(propName(p)!, p.initializer);
          }
        } else exportValue("default", right);
      } else if (exportsMember !== null) {
        exportValue(exportsMember, right);
      } else {
        const key = keyOf(left);
        if (key) bind(key, n.right);
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);

  collectWrappers(info, vendors);
  return info;
}

interface Params {
  names: (string | null)[]; // plain parameter names by position
  inside: Map<string, number>; // names bound inside a destructured parameter -> its position
}

function paramsOf(fn: ts.SignatureDeclaration): Params {
  const names: (string | null)[] = [];
  const inside = new Map<string, number>();
  fn.parameters.forEach((p, i) => {
    names.push(ts.isIdentifier(p.name) ? p.name.text : null);
    if (ts.isObjectBindingPattern(p.name)) for (const el of p.name.elements) if (ts.isIdentifier(el.name)) inside.set(el.name.text, i);
  });
  return { names, inside };
}

/** Finds functions that wrap a vendor URL call whose path is one of their parameters. */
function collectWrappers(info: FileInfo, vendors: Vendor[]): void {
  const { sf, consts, tmpls } = info;
  const stack: { key: string | null; params: Params }[] = [];
  const fnKey = (n: ts.Node): string | null => {
    if (ts.isFunctionDeclaration(n)) return n.name?.text ?? null;
    if (ts.isMethodDeclaration(n)) return ts.isIdentifier(n.name) ? `this.${n.name.text}` : null;
    const parent = n.parent;
    if (ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) return parent.name.text;
    if (ts.isPropertyDeclaration(parent) && ts.isIdentifier(parent.name)) return `this.${parent.name.text}`;
    return null;
  };
  const visit = (n: ts.Node): void => {
    const fn = isFn(n);
    if (fn) stack.push({ key: fnKey(n), params: paramsOf(n as ts.SignatureDeclaration) });
    const top = stack[stack.length - 1];
    if (top?.key && (ts.isCallExpression(n) || ts.isNewExpression(n))) {
      for (const arg of n.arguments ?? []) {
        const resolved = resolveArg(arg, consts, tmpls, sf);
        if (resolved === null) continue;
        const host = hostOf(resolved);
        const vendor = host === null ? undefined : vendors.find((x) => x.hosts.some((h) => h.toLowerCase() === host));
        if (!vendor) continue;
        const pathParam = top.params.names.findIndex((p) => p !== null && resolved.includes("${" + p + "}"));
        if (pathParam === -1 || info.bindings.has(top.key)) continue;
        const { names, inside } = top.params;
        const paramIndex = (e: ts.Expression): number | null => {
          let u = unwrap(e);
          // `x ?? "GET"` and `x || "GET"`: the caller's value is on the left.
          while (ts.isBinaryExpression(u) && (u.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken || u.operatorToken.kind === ts.SyntaxKind.BarBarToken)) u = unwrap(u.left);
          if (ts.isIdentifier(u) && names.indexOf(u.text) !== -1) return names.indexOf(u.text);
          return null;
        };
        let method = methodFor(n);
        let methodParam: number | null = null;
        let initParam: number | null = null;
        const init = ts.isIdentifier(n.expression) && n.expression.text === "fetch" && n.arguments?.[1] ? unwrap(n.arguments[1]) : null;
        if (init && method === "*") {
          if (ts.isObjectLiteralExpression(init)) {
            for (const p of init.properties) {
              if (ts.isSpreadAssignment(p)) initParam = paramIndex(p.expression) ?? initParam;
              else if (ts.isShorthandPropertyAssignment(p) && p.name.text === "method") {
                const i = names.indexOf("method");
                if (i !== -1) methodParam = i;
                else initParam = inside.get("method") ?? initParam;
              } else if (ts.isPropertyAssignment(p) && propName(p) === "method") {
                const v = unwrap(p.initializer);
                const direct = paramIndex(v);
                let u = v;
                while (ts.isBinaryExpression(u)) u = unwrap(u.left);
                if (direct !== null) methodParam = direct;
                else if (ts.isIdentifier(u) && inside.has(u.text)) initParam = inside.get(u.text)!;
                else if (ts.isPropertyAccessExpression(u) && u.name.text === "method") initParam = paramIndex(u.expression) ?? initParam;
              }
            }
          } else initParam = paramIndex(init);
        }
        if (init === null && ts.isIdentifier(n.expression) && n.expression.text === "fetch") method = "GET";
        const line = lineOf(sf, arg);
        const w: Wrapper = {
          template: resolved,
          hole: "${" + names[pathParam] + "}",
          pathParam,
          method,
          methodParam,
          initParam,
          vendor,
          callers: 0,
          own: {
            vendor: vendor.id,
            via: "url",
            method: methodFor(n),
            path: normalizePath(resolved),
            ...argKeysOf(sf, n.arguments ?? [], arg),
            file: info.rel,
            line,
            endLine: endLineOf(sf, n),
            snippet: snippetOf(sf, line),
          },
        };
        info.bindings.set(top.key, { kind: "wrapper", w });
        info.wrapped.add(arg);
        info.wrappers.push(w);
      }
    }
    ts.forEachChild(n, visit);
    if (fn) stack.pop();
  };
  visit(sf);
}

/** Resolves an import specifier to a project file, or null. */
function moduleResolver(rels: string[]): (from: string, spec: string) => string | null {
  const noExt = (r: string) => r.replace(EXT, "");
  const byPath = new Map<string, string>();
  for (const r of rels) if (!byPath.has(noExt(r))) byPath.set(noExt(r), r);
  const find = (p: string): string | null => byPath.get(p) ?? byPath.get(`${p}/index`) ?? null;
  return (from, spec) => {
    const bare = spec.replace(/\.(js|jsx|mjs|cjs|ts|tsx|mts|cts)$/, "");
    if (spec.startsWith(".")) return find(posix.normalize(posix.join(posix.dirname(from), bare)));
    if (!ALIAS_RE.test(spec)) return null;
    const tail = bare.replace(ALIAS_RE, "");
    if (!tail) return null;
    const hits = new Set<string>();
    for (const [p, r] of byPath) {
      if (p === tail || p.endsWith(`/${tail}`) || p === `${tail}/index` || p.endsWith(`/${tail}/index`)) hits.add(r);
    }
    return hits.size === 1 ? [...hits][0] : null;
  };
}

/** Gives every file's names their meaning, following imports until nothing changes. */
function link(infos: Map<string, FileInfo>): void {
  const resolveModule = moduleResolver([...infos.keys()]);
  const exported = (rel: string, name: string, depth = 0): Binding | undefined => {
    const info = infos.get(rel);
    if (!info || depth > 4) return undefined;
    const key = info.exports.get(name);
    if (key !== undefined) return info.bindings.get(key);
    for (const spec of info.stars) {
      const target = resolveModule(rel, spec);
      const b = target ? exported(target, name, depth + 1) : undefined;
      if (b) return b;
    }
    return undefined;
  };
  for (const info of infos.values()) {
    for (const n of info.news) {
      const v = info.ctorVendor.get(n.ctor);
      if (v && !info.bindings.has(n.key)) info.bindings.set(n.key, { kind: "sdk", vendor: v });
    }
  }
  for (let round = 0; round < 6; round++) {
    let changed = false;
    const set = (info: FileInfo, key: string, b: Binding): void => {
      if (info.bindings.has(key)) return;
      info.bindings.set(key, b);
      changed = true;
    };
    for (const info of infos.values()) {
      for (const imp of info.imports) {
        if (info.bindings.has(imp.local)) continue;
        const target = resolveModule(info.rel, imp.spec);
        const b = target ? exported(target, imp.name) : undefined;
        if (b) set(info, imp.local, b);
      }
      for (const f of info.factories) {
        if (info.bindings.has(f.key)) continue;
        const v = f.ctors.map((c) => info.ctorVendor.get(c)).find((x) => x !== undefined);
        const kept = f.keys.map((k) => info.bindings.get(k)).find((b) => b?.kind === "sdk");
        if (v) set(info, f.key, { kind: "factory", vendor: v });
        else if (kept?.kind === "sdk") set(info, f.key, { kind: "factory", vendor: kept.vendor });
      }
      for (const d of info.derived) {
        const b = info.bindings.get(d.callee);
        if (b?.kind === "factory") set(info, d.key, { kind: "sdk", vendor: b.vendor });
      }
    }
    if (!changed) break;
  }
}

export interface InventoryOptions {
  /** Field names to look for as reads (`x.field`, `x["field"]`, `{ field } = x`), by vendor id. */
  reads?: Map<string, Set<string>>;
}

export function inventory(root: string, vendors: Vendor[], files?: string[], opts: InventoryOptions = {}): CallSite[] {
  const all: string[] = [];
  walk(root, root, all);
  let wanted: Set<string> | null = null;
  if (files) {
    wanted = new Set<string>();
    for (const f of files) {
      const rel = relative(root, resolve(root, f)).split(sep).join("/");
      if (rel === ".." || rel.startsWith("../")) continue;
      if (!EXT.test(rel) || skippedPath(rel)) continue;
      wanted.add(rel);
    }
  }
  const infos = new Map<string, FileInfo>();
  for (const rel of all) {
    let text: string;
    try {
      text = readFileSync(join(root, rel), "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw e;
    }
    infos.set(rel, collectFile(rel, text, vendors));
  }
  link(infos);

  const out: CallSite[] = [];
  for (const info of infos.values()) emit(info, vendors, out, opts);
  // A wrapper nobody calls with a readable path still shows its own call.
  for (const info of infos.values()) for (const w of info.wrappers) if (w.callers === 0) out.push(w.own);

  const kept = wanted ? out.filter((s) => wanted.has(s.file)) : out;
  kept.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line));
  return kept;
}

function emit(info: FileInfo, vendors: Vendor[], out: CallSite[], opts: InventoryOptions): void {
  const first = out.length;
  const { sf, consts, tmpls, rel } = info;
  const vendorOfUrl = (url: string): Vendor | undefined => {
    const host = hostOf(url);
    return host === null ? undefined : vendors.find((x) => x.hosts.some((h) => h.toLowerCase() === host));
  };
  const add = (node: ts.Node, end: ts.Node, s: Omit<CallSite, "file" | "line" | "endLine" | "snippet">): void => {
    const line = lineOf(sf, node);
    out.push({ ...s, file: rel, line, endLine: endLineOf(sf, end), snippet: snippetOf(sf, line) });
  };
  const bound = (e: ts.Expression): Binding | undefined => {
    const k = keyOf(e);
    return k === null ? undefined : info.bindings.get(k);
  };

  // Vendors whose webhook events this file may handle: the file names them.
  const lower = (rel + "\n" + sf.text).toLowerCase();
  const eventVendors = vendors.filter((v) => lower.includes(v.id.toLowerCase()) || v.hosts.some((h) => lower.includes(h.toLowerCase())));
  const hosts = new Set(vendors.flatMap((v) => v.hosts.map((h) => h.toLowerCase())));
  const event = (raw: ts.Node): void => {
    if (eventVendors.length === 0 || !ts.isStringLiteralLike(raw)) return;
    if (!EVENT_RE.test(raw.text) || hosts.has(raw.text)) return;
    for (const v of eventVendors) add(raw, raw, { vendor: v.id, via: "event", method: "*", path: null, argKeys: null, event: raw.text });
  };

  const visit = (n: ts.Node): void => {
    if (ts.isCallExpression(n) || ts.isNewExpression(n)) {
      const args = n.arguments ?? [];
      // url sites
      for (const arg of args) {
        if (info.wrapped.has(arg)) continue;
        const resolved = resolveArg(arg, consts, tmpls, sf);
        if (resolved === null) continue;
        const v = vendorOfUrl(resolved);
        if (v) add(arg, n, { vendor: v.id, via: "url", method: methodFor(n), path: normalizePath(resolved), ...argKeysOf(sf, args, arg) });
      }
      // version pin in constructor options
      if (ts.isNewExpression(n) && ts.isIdentifier(n.expression)) {
        const v = info.ctorVendor.get(n.expression.text);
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
      if (ts.isCallExpression(n)) {
        const callee = unwrap(n.expression);
        // sdk calls: `client.a.b()`, `this.client.a.b()`, `getClient().a.b()`
        const c = chainOf(callee);
        if (c) {
          const root = unwrapAwait(c.root);
          let vendor: Vendor | undefined;
          let chain = c.parts;
          if (ts.isIdentifier(root)) {
            const b = info.bindings.get(root.text);
            if (b?.kind === "sdk") vendor = b.vendor;
          } else if (root.kind === ts.SyntaxKind.ThisKeyword && c.parts.length > 1) {
            const b = info.bindings.get(`this.${c.parts[0]}`);
            if (b?.kind === "sdk") {
              vendor = b.vendor;
              chain = c.parts.slice(1);
            }
          } else if (ts.isCallExpression(root)) {
            const b = bound(root.expression);
            if (b?.kind === "factory") vendor = b.vendor;
          }
          const mapped = vendor?.sdk?.methods[chain.join(".")];
          const ep = mapped ? parseEndpoint(mapped) : null;
          if (vendor && ep) add(n, n, { vendor: vendor.id, via: "sdk", method: ep.method, path: ep.path, ...argKeysOf(sf, n.arguments, null), sdkMethod: chain.join(".") });
        }
        // calls on a client made with a base URL
        const first = n.arguments[0];
        const verb = ts.isPropertyAccessExpression(callee) ? callee.name.text : null;
        const client = ts.isPropertyAccessExpression(callee) ? bound(callee.expression) : bound(callee);
        if (client?.kind === "http" && first && (verb === null || HTTP_VERBS.has(verb) || verb === "request" || verb === "head")) {
          const cfg = unwrap(first);
          let path: string | null = null;
          let method = verb !== null && verb !== "request" ? verb.toUpperCase() : "GET";
          if (ts.isObjectLiteralExpression(cfg)) {
            if (verb === null || verb === "request") {
              for (const p of cfg.properties) {
                if (ts.isPropertyAssignment(p) && propName(p) === "url") path = resolveArg(p.initializer, consts, tmpls, sf);
              }
              method = methodOfInit(cfg);
            }
          } else {
            path = resolveArg(first, consts, tmpls, sf);
            const second = n.arguments[1] && unwrap(n.arguments[1]);
            if (verb === null && second) method = ts.isObjectLiteralExpression(second) ? methodOfInit(second) : "*";
          }
          if (path !== null) {
            const url = joinUrl(client.base, path);
            const v = vendorOfUrl(url);
            if (v) add(n, n, { vendor: v.id, via: "url", method, path: normalizePath(url), ...argKeysOf(sf, n.arguments, first) });
          }
        }
        // calls of a wrapper function
        const wb = bound(callee);
        if (wb?.kind === "wrapper") {
          const w = wb.w;
          const pathArg = n.arguments[w.pathParam];
          const path = pathArg ? resolveArg(pathArg, consts, tmpls, sf) : null;
          if (pathArg && path !== null) {
            let method = w.method;
            if (method === "*" && w.methodParam !== null) {
              const m = n.arguments[w.methodParam];
              method = (m && strLit(m)?.text.toUpperCase()) || "*";
            } else if (method === "*" && w.initParam !== null) {
              const i = n.arguments[w.initParam] && unwrap(n.arguments[w.initParam]);
              method = !i ? "GET" : ts.isObjectLiteralExpression(i) ? methodOfInit(i) : "*";
            }
            w.callers++;
            add(n, n, { vendor: w.vendor.id, via: "url", method, path: normalizePath(w.template.replace(w.hole, path)), ...argKeysOf(sf, n.arguments, pathArg) });
          }
        }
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
    // webhook event names: `case "a.b":`, `x === "a.b"`, `["a.b"]`, `{ "a.b": handler }`
    if (ts.isCaseClause(n)) event(unwrap(n.expression));
    else if (ts.isBinaryExpression(n) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken].includes(n.operatorToken.kind)) {
      event(unwrap(n.left));
      event(unwrap(n.right));
    } else if (ts.isArrayLiteralExpression(n)) for (const el of n.elements) event(unwrap(el));
    else if (ts.isPropertyAssignment(n) && ts.isStringLiteralLike(n.name)) event(n.name);
    // reads of a watched field: `x.field`, `x["field"]`, `const { field } = x`
    if (opts.reads) {
      if (ts.isPropertyAccessExpression(n)) read(n.name.text, n.name, n);
      else if (ts.isElementAccessExpression(n) && ts.isStringLiteralLike(n.argumentExpression)) read(n.argumentExpression.text, n.argumentExpression, n);
      else if (ts.isBindingElement(n) && ts.isObjectBindingPattern(n.parent)) {
        const name = n.propertyName ?? n.name;
        if (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) read(name.text, name, null);
      }
    }
    ts.forEachChild(n, visit);
  };
  const reads: { vendor: string; node: ts.Node; field: string }[] = [];
  const read = (field: string, node: ts.Node, access: ts.Expression | null): void => {
    for (const [vendor, fields] of opts.reads ?? []) {
      if (!fields.has(field)) continue;
      // `client.charges.create()`: a member of the SDK client is not a field of a returned object.
      if (access) {
        let root: ts.Expression = access;
        let inner: ts.Expression = access;
        while (ts.isPropertyAccessExpression(root) || ts.isElementAccessExpression(root)) {
          inner = root;
          root = root.expression;
        }
        const b = root.kind === ts.SyntaxKind.ThisKeyword ? bound(inner) : bound(root);
        if (b?.kind === "sdk") continue;
      }
      reads.push({ vendor, node, field });
    }
  };
  visit(sf);
  // A read counts only in a file that uses the vendor in some other way.
  const here = new Set(out.slice(first).map((s) => s.vendor));
  for (const w of info.wrappers) here.add(w.vendor.id);
  for (const r of reads) {
    if (here.has(r.vendor)) add(r.node, r.node, { vendor: r.vendor, via: "read", method: "*", path: null, argKeys: null, field: r.field });
  }
}
