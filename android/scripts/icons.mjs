// The phone's icons from the drawings in assets/, with the Mac's Chrome: node scripts/icons.mjs (or only one: icons.mjs watch)
// logo.svg is the panda, logo-dusk.svg the evening hills behind it, logo-mono.svg Android's one-colour icon.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const assets = path.join(import.meta.dirname, "../assets");
const shapes = (file) => fs.readFileSync(path.join(assets, file), "utf8").replace(/<\/?svg[^>]*>/g, "");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "icons-"));
// side: how many of the drawing's 100 units the picture shows. Android shows the middle two thirds of its layers: 150
for (const [name, files, side, px] of [
  ["icon", ["logo-dusk.svg", "logo.svg"], 100, 1024],
  ["icon-background", ["logo-dusk.svg"], 150, 1024],
  ["icon-foreground", ["logo.svg"], 150, 1024],
  ["icon-mono", ["logo-mono.svg"], 150, 1024],
  // in the phone's bar at the top, beside a notification
  ["notify", ["logo-mono.svg"], 108, 96],
  // inside the app, apart, so that the panda can breathe. It reaches 5 units past each edge
  ["dusk", ["logo-dusk.svg"], 100, 384],
  ["panda", ["logo.svg"], 110, 420],
  // awake, with an order slip: the card of today's orders. Its eyelids close in three pictures when the amounts are hidden
  ["watch", ["watch.svg"], 110, 420],
  ["watch-half", ["watch-half.svg"], 110, 420],
  ["watch-shut", ["watch-shut.svg"], 110, 420],
]) {
  const at = (100 - side) / 2;
  draw(name, `${at} ${at} ${side} ${side}`, px, px, files.map(shapes).join(""));
}
// while the app starts: the icon with its round corners, as large as the app shows it right after (_layout.tsx)
draw("splash", "0 0 100 100", 672, 672, `<clipPath id="corners"><rect width="100" height="100" rx="24"/></clipPath><g clip-path="url(#corners)">${shapes("logo-dusk.svg")}${shapes("logo.svg")}</g>`);
// Home's picture: the same hills, wide, with the panda asleep on the right
draw("scene", "-50 5 200 83.33", 1080, 450, `${shapes("logo-dusk.svg")}<g transform="translate(56 9) scale(0.86)">${shapes("logo.svg")}</g>`);
fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });

function draw(name, box, w, h, inside) {
  if (process.argv[2] && !name.startsWith(process.argv[2])) return;
  const page = path.join(tmp, `${name}.html`);
  fs.writeFileSync(page, `<body style="margin:0;background:transparent"><svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${box}" style="display:block">${inside}</svg>`);
  execFileSync("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", ["--headless=new", `--user-data-dir=${tmp}/chrome`, `--window-size=${w},${h}`, "--hide-scrollbars", "--default-background-color=00000000", `--screenshot=${path.join(assets, `${name}.png`)}`, `file://${page}`], { stdio: "ignore", timeout: 30_000 });
}
