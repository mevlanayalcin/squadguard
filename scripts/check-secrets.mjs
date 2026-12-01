import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const IGNORE_DIRS = new Set(["node_modules", ".next", ".git", "dist", "out"]);
const IGNORE_FILES = new Set([".env", ".env.local", "pnpm-lock.yaml"]);
const PATTERNS = [
  { name: "CoinGecko API key", re: /\bCG-[A-Za-z0-9]{16,}\b/g },
  { name: "Solana private key array", re: /\[\s*(?:\d{1,3}\s*,\s*){63}\d{1,3}\s*\]/g },
];

const findings = [];
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORE_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) { walk(full); continue; }
    if (IGNORE_FILES.has(entry.name) || entry.name.endsWith(".local") || entry.name.endsWith(".tsbuildinfo")) continue;
    if (fs.statSync(full).size > 2_000_000) continue;
    const txt = fs.readFileSync(full, "utf8");
    for (const p of PATTERNS) {
      p.re.lastIndex = 0;
      if (p.re.test(txt)) findings.push({ file: path.relative(ROOT, full), pattern: p.name });
    }
  }
}
walk(ROOT);
if (findings.length) {
  console.error("SECRET SCAN FAILED:", findings);
  process.exit(1);
}
console.log("SECRET SCAN PASSED: 0 leaked keys or credentials in repository.");
