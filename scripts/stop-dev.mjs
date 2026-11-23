#!/usr/bin/env node
/**
 * stop-dev.mjs — free ports 3000/4000 before starting `npm run dev`.
 *
 * Two dev servers fighting over :4000 produce a wall of Nest route logs and then
 * `EADDRINUSE`, which crashes the watcher and hides the real instance. This
 * stops whatever is listening, waits until the ports are actually released, and
 * exits quietly when nothing was running.
 *
 * Usage: npm run dev:stop
 */

import { execFileSync } from "node:child_process";
import net from "node:net";

const PORTS = [3000, 4000];

const portInUse = (port) =>
  new Promise((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port });
    const done = (result) => {
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(700);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
  });

function pidsForWindows(port) {
  try {
    const out = execFileSync(
      "powershell",
      [
        "-NoProfile",
        "-Command",
        `(Get-NetTCPConnection -State Listen -LocalPort ${port} -ErrorAction SilentlyContinue).OwningProcess`,
      ],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }
    );
    return out
      .split(/\r?\n/)
      .map((line) => Number(line.trim()))
      .filter((pid) => Number.isInteger(pid) && pid > 0);
  } catch {
    return [];
  }
}

function pidsForPosix(port) {
  try {
    const out = execFileSync("lsof", ["-ti", `tcp:${port}`, "-sTCP:LISTEN"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return out
      .split(/\r?\n/)
      .map((line) => Number(line.trim()))
      .filter((pid) => Number.isInteger(pid) && pid > 0);
  } catch {
    return [];
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  const pids = new Set();
  for (const port of PORTS) {
    const list = process.platform === "win32" ? pidsForWindows(port) : pidsForPosix(port);
    for (const pid of list) pids.add(pid);
  }

  if (!pids.size) {
    console.log("Ports 3000/4000 are already free.");
    return;
  }

  for (const pid of pids) {
    try {
      process.kill(pid, "SIGTERM");
      console.log(`stopped process ${pid}`);
    } catch (error) {
      // On Windows SIGTERM is a hard terminate; a missing process is not an error.
      if (error?.code !== "ESRCH") console.warn(`could not stop ${pid}: ${error.message}`);
    }
  }

  // Give the OS a moment to release the sockets; without this the next
  // `npm run dev` can still hit EADDRINUSE on the very same port.
  for (let attempt = 0; attempt < 20; attempt++) {
    const busy = [];
    for (const port of PORTS) if (await portInUse(port)) busy.push(port);
    if (!busy.length) {
      console.log("Ports 3000/4000 are free. Run `npm run dev`.");
      return;
    }
    await sleep(500);
  }
  console.warn("Ports are still busy after 10s — close the terminal running the old dev server.");
  process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
