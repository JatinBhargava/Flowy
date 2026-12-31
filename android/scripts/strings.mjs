// src/lib/strings.ts: the Hindi and Hinglish of every tt("…") in the app, from the website's own dictionaries, so a
// phrase reads the same in both. The app's own phrases are in scripts/own.json: { "English": ["हिंदी", "Hinglish"] }.
import fs from "node:fs";
import path from "node:path";

const root = path.join(import.meta.dirname, "..");
const files = fs.globSync("src/**/*.{ts,tsx}", { cwd: root }).filter((f) => !f.endsWith("strings.ts"));
const keys = new Set(["red", "green", "monthly", "weekly", "daily", "5-min", "open ≤ ₹200", "Your answer?", "last day's high", "last day's low", "last day's close", "pivot", "CPR top", "CPR bottom", "5-day high", "5-day low", "20-day high", "20-day low", "20-day EMA", "50-day EMA", "round number", "Trailing SL", "buying", "in trade", "selling", "closed", "not bought"]); // what a stock is missing: sent by the server; and a real index trade's states
for (const f of files) for (const m of fs.readFileSync(path.join(root, f), "utf8").matchAll(/\btt\(\s*("(?:[^"\\]|\\.)*")/g)) keys.add(JSON.parse(m[1]));
for (const f of ["sort", "orb"]) for (const m of fs.readFileSync(path.join(root, `src/lib/${f}.ts`), "utf8").matchAll(/\["\w+", ("[^"]+")\]/g)) keys.add(JSON.parse(m[1])); // the sort menus and ORB states
const own = JSON.parse(fs.readFileSync(path.join(root, "scripts/own.json"), "utf8"));
const site = await Promise.all(["i18n-hi", "i18n-hinglish"].map(async (n) => Object.values(await import(path.join(root, `../production/src/lib/${n}.ts`)))[0]));
const missing = [];
const out = ["HI", "HINGLISH"].map((name, i) => {
  const rows = [...keys].sort().flatMap((k) => {
    const v = own[k]?.[i] ?? site[i][k];
    if (v === undefined) missing.push(`${name}: ${k}`);
    return v === undefined ? [] : [`  ${JSON.stringify(k)}: ${JSON.stringify(v)},`];
  });
  return `export const ${name}: Record<string, string> = {\n${rows.join("\n")}\n};\n`;
});
fs.writeFileSync(path.join(root, "src/lib/strings.ts"), `// made by scripts/strings.mjs (npm run strings): do not edit\n${out.join("\n")}`);
// the 09:45 plan's rules are the website's own file, copied so that both give the same trades
const orb = fs.readFileSync(path.join(root, "../production/src/lib/orb-second.ts"), "utf8").replace('"./scanner"', '"./orb"');
fs.writeFileSync(path.join(root, "src/lib/orb-second.ts"), `// copied from the website by scripts/strings.mjs (npm run strings): do not edit\n${orb}`);
for (const f of ["index-odds.json", "index-odds-macd.json"]) fs.copyFileSync(path.join(root, "../production/src/lib", f), path.join(root, "src/lib", f)); // and the past results at every index limit
// and where each saved answer is kept (the table split), the same on both
fs.writeFileSync(path.join(root, "src/lib/tables.ts"), `// copied from the website by scripts/strings.mjs (npm run strings): do not edit\n${fs.readFileSync(path.join(root, "../production/src/lib/tables.ts"), "utf8")}`);
// and the RSI's trend lines, so both draw the same ones
fs.writeFileSync(path.join(root, "src/lib/trend-lines.ts"), `// copied from the website by scripts/strings.mjs (npm run strings): do not edit\n${fs.readFileSync(path.join(root, "../production/src/lib/trend-lines.ts"), "utf8")}`);
// and the option planner's sums, the same on both
fs.writeFileSync(path.join(root, "src/lib/option-plan.ts"), `// copied from the website by scripts/strings.mjs (npm run strings): do not edit\n${fs.readFileSync(path.join(root, "../production/src/lib/option-plan.ts"), "utf8")}`);
// and the global market status' shape and sums
fs.writeFileSync(path.join(root, "src/lib/world.ts"), `// copied from the website by scripts/strings.mjs (npm run strings): do not edit\n${fs.readFileSync(path.join(root, "../production/src/lib/world.ts"), "utf8")}`);
// and the day's levels
fs.writeFileSync(path.join(root, "src/lib/day-levels.ts"), `// copied from the website by scripts/strings.mjs (npm run strings): do not edit\n${fs.readFileSync(path.join(root, "../production/src/lib/day-levels.ts"), "utf8")}`);
// and the live prices' listener (Supabase Realtime), the same on both
const live = fs.readFileSync(path.join(root, "../production/src/lib/live.ts"), "utf8");
fs.writeFileSync(path.join(root, "src/lib/live.ts"), `// copied from the website by scripts/strings.mjs (npm run strings): do not edit\n${live}`);
// and the list of changes, for "What's new" in Account
const log = fs.readFileSync(path.join(root, "../production/src/lib/changelog.ts"), "utf8");
fs.writeFileSync(path.join(root, "src/lib/changelog.ts"), `// copied from the website by scripts/strings.mjs (npm run strings): do not edit\n${log}`);
console.log(`${keys.size} phrases`);
if (missing.length) {
  console.log(`missing:\n${missing.join("\n")}`);
  process.exit(1);
}
