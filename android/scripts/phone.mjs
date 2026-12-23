// npm run phone: Expo Go by QR code, with sign-in. Supabase never returns to a bare number address such as
// exp://192.168.1.5:8081, so the same address is given a name: 192.168.1.5.nip.io (a public DNS service that answers
// with the number in the name; the app itself still goes over the Wi-Fi).
import { spawn } from "node:child_process";
import os from "node:os";

const port = process.argv[2] ?? "8081";
const ip = Object.values(os.networkInterfaces()).flat().find((a) => a?.family === "IPv4" && !a.internal && /^(192\.168|10|172\.(1[6-9]|2\d|3[01]))\./.test(a.address))?.address;
if (!ip) throw new Error("Connect this computer to the Wi-Fi first");
const host = `${ip}.nip.io`;
console.log(`\nSupabase > Authentication > URL Configuration > Redirect URLs needs:\n  exp://${host}:${port}/--/auth\n`);
const run = spawn("npx", ["expo", "start", "--port", port], { stdio: "inherit", env: { ...process.env, REACT_NATIVE_PACKAGER_HOSTNAME: host } });
run.on("exit", (code) => process.exit(code ?? 0));
process.on("SIGTERM", () => run.kill());
