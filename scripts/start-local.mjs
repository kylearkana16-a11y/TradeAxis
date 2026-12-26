// P2K.6: starts the released personal build of this folder on this computer only. `node scripts/start-local.mjs --env <file> [--port 3000]
// [--no-open]`. It never starts a second TradeAxis, and stops nothing without asking. Guide: docs/backend/operations.md, "Local server".
import { execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";

/**
 * What the port holds. `html` is the sign-in page it served, null when nothing answered as a web page. TradeAxis names its build in the page.
 * @returns {"free" | "same" | "older" | "foreign"}
 */
export function verdict({ listening, html, buildId }) {
  if (!listening) return "free";
  if (!html || !/<title>TradeAxis<\/title>/.test(html)) return "foreign";
  return html.includes(buildId) ? "same" : "older";
}

/** The processes listening on a port, from the output of `netstat -ano`. */
export function listeners(netstat, port) {
  const found = netstat.split(/\r?\n/).map((line) => /^\s*TCP\s+\S+:(\d+)\s+\S+:0\s+\S+\s+(\d+)\s*$/.exec(line));
  return [...new Set(found.filter((m) => m && Number(m[1]) === port).map((m) => Number(m[2])))];
}

/** Only `next start` and this launcher, both run by Node.js, are ever offered to be stopped. */
export const isOwnServer = (commandLine) =>
  /node(\.exe)?"?\s/i.test(commandLine) && /next[\\/]dist[\\/]bin[\\/]next"?\s+start\b|scripts[\\/]start-local\.mjs\b/i.test(commandLine);

const connects = (host, port) =>
  new Promise((resolve) => {
    const socket = net.connect({ host, port, timeout: 2_000 });
    const done = (answer) => {
      socket.destroy();
      resolve(answer);
    };
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
    socket.once("timeout", () => done(false));
  });

async function signInPage(port) {
  try {
    const response = await fetch(`http://localhost:${port}/login`, { redirect: "manual", signal: AbortSignal.timeout(15_000) });
    return response.status === 200 ? await response.text() : null;
  } catch {
    return null;
  }
}

const commandLineOf = (pid) =>
  execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `(Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').CommandLine`], { encoding: "utf8" });

async function main() {
  const args = process.argv.slice(2);
  const option = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const port = Number(option("--port", "3000"));
  const env = path.resolve(option("--env", path.join(root, ".env.local")));
  const address = `http://localhost:${port}`;
  const open = () => !args.includes("--no-open") && spawn("cmd.exe", ["/c", "start", "", address], { stdio: "ignore", detached: true }).unref();
  const stop = (message) => {
    console.error(`\n${message}`);
    process.exit(1);
  };

  const idFile = path.join(root, ".next", "BUILD_ID");
  if (!existsSync(idFile)) stop(`No build in ${root}. Run "npm run build" there first.`);
  if (!existsSync(env)) stop(`The settings file ${env} does not exist.`);
  const buildId = readFileSync(idFile, "utf8").trim();

  const listening = (await connects("127.0.0.1", port)) || (await connects("::1", port));
  const state = verdict({ listening, html: listening ? await signInPage(port) : null, buildId });
  if (state === "same") {
    console.log(`TradeAxis is already running at ${address}. Nothing was started.`);
    open();
    return;
  }
  if (state === "foreign") stop(`Port ${port} is used by another program. It was left alone, and TradeAxis was not started.`);
  if (state === "older") {
    const pids = listeners(execFileSync("netstat", ["-ano", "-p", "TCP"], { encoding: "utf8" }) + execFileSync("netstat", ["-ano", "-p", "TCPv6"], { encoding: "utf8" }), port);
    if (!pids.length || !pids.every((pid) => isOwnServer(commandLineOf(pid)))) stop(`Another version of TradeAxis answers at ${address}. Close it, then start again.`);
    if (!process.stdin.isTTY) stop(`An older TradeAxis is running at ${address}. Close it, then start again.`);
    const ask = createInterface({ input: process.stdin, output: process.stdout });
    const answer = await ask.question("An older TradeAxis is running. Stop it and start the released version? [y/N] ");
    ask.close();
    if (!/^y(es)?$/i.test(answer.trim())) stop("The running version was left alone.");
    for (const pid of pids) process.kill(pid);
    for (let i = 0; i < 40 && ((await connects("127.0.0.1", port)) || (await connects("::1", port))); i++) await new Promise((r) => setTimeout(r, 250));
  }

  // Only this computer can reach it. Browsers and the connector use "localhost", which Windows tries as ::1 first, so that address leads there too.
  const server = spawn(process.execPath, [`--env-file=${env}`, path.join("node_modules", "next", "dist", "bin", "next"), "start", "-H", "127.0.0.1", "-p", String(port)], { cwd: root, stdio: "inherit" });
  const second = net.createServer((from) => {
    const to = net.connect(port, "127.0.0.1");
    from.pipe(to).pipe(from);
    from.on("error", () => to.destroy());
    to.on("error", () => from.destroy());
    from.on("close", () => to.destroy());
    to.on("close", () => from.destroy());
  });
  second.on("error", (error) => console.error(`localhost over IPv6 is not available (${error.code}); http://127.0.0.1:${port} works.`));
  second.listen(port, "::1");
  server.on("exit", (code) => process.exit(code ?? 1));
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => server.kill());

  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 500));
    const html = await signInPage(port);
    if (!html) continue;
    if (verdict({ listening: true, html, buildId }) !== "same") break;
    console.log(`\nTradeAxis is ready at ${address} (build ${buildId}). Close this window to stop it.`);
    open();
    return;
  }
  server.kill();
  stop("TradeAxis did not start correctly: its sign-in page was not found. Is this the personal build?");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
