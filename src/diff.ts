import { execFileSync } from "node:child_process";

function unquote(s: string): string {
  if (!(s.length >= 2 && s.startsWith('"') && s.endsWith('"'))) return s;
  const body = s.slice(1, -1);
  const bytes: number[] = [];
  const simple: Record<string, string> = { n: "\n", t: "\t", r: "\r", a: "\x07", b: "\b", f: "\f", v: "\v", '"': '"', "\\": "\\" };
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c !== "\\") {
      bytes.push(...Buffer.from(c));
      continue;
    }
    const n = body[++i];
    if (/[0-7]/.test(n)) {
      let oct = n;
      while (oct.length < 3 && /[0-7]/.test(body[i + 1] ?? "")) oct += body[++i];
      bytes.push(parseInt(oct, 8));
    } else {
      bytes.push(...Buffer.from(simple[n] ?? n));
    }
  }
  return Buffer.from(bytes).toString("utf8");
}

function filePath(rest: string): string {
  const p = unquote(rest.replace(/\t$/, ""));
  return p.startsWith("b/") ? p.slice(2) : p;
}

/** Lines added per file (paths relative to root) by `git diff -U0 <range>`. Throws if git rejects the range. */
export function addedLines(root: string, range: string): Map<string, Set<number>> {
  const text = execFileSync(
    "git",
    ["-c", "core.quotepath=false", // --text and --no-textconv: a .gitattributes line or a NUL byte in the checked-out tree must not hide added lines
      "diff", "-U0", "--no-color", "--no-ext-diff", "--text", "--no-textconv", "--src-prefix=a/", "--dst-prefix=b/", "--relative", range, "--"],
    { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] },
  );
  const out = new Map<string, Set<number>>();
  let set: Set<number> | null = null;
  let oldLeft = 0;
  let newLeft = 0;
  let newLine = 0;
  let sawOld = false;
  for (const line of text.split("\n")) {
    if (oldLeft > 0 || newLeft > 0) {
      const c = line[0];
      if (c === "+") {
        set?.add(newLine++);
        newLeft--;
        continue;
      }
      if (c === "-") {
        oldLeft--;
        continue;
      }
      if (c === " ") {
        oldLeft--;
        newLeft--;
        newLine++;
        continue;
      }
      if (c === "\\") continue;
      oldLeft = newLeft = 0;
    }
    if (line.startsWith("--- ")) {
      sawOld = true;
      continue;
    }
    if (sawOld && line.startsWith("+++ ")) {
      sawOld = false;
      const p = line.slice(4);
      if (p === "/dev/null") {
        set = null;
      } else {
        const file = filePath(p);
        set = out.get(file) ?? new Set<number>();
        out.set(file, set);
      }
      continue;
    }
    sawOld = false;
    const m = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (m) {
      oldLeft = m[1] === undefined ? 1 : +m[1];
      newLine = +m[2];
      newLeft = m[3] === undefined ? 1 : +m[3];
    }
  }
  return out;
}
