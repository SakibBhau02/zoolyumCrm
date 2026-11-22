#!/usr/bin/env node
/**
 * reset-to-production.mjs — wipe a development database and rebuild it as a
 * clean production install.
 *
 * What it does:
 *   1. Refuses to run when NODE_ENV=production (this is a laptop/VPS first-run tool).
 *   2. Stops if the API is still listening on :4000 (an open connection blocks
 *      the schema drop).
 *   3. `prisma migrate reset --force --skip-seed` — drops the schema, replays
 *      every migration, and does NOT re-run the demo seed.
 *   4. Runs the production bootstrap: roles, GL chart of accounts, pipeline
 *      stages, settings, branding, fiscal periods, leave policies, expense
 *      categories and ONE owner login.
 *   5. Deletes uploaded demo files from apps/api/uploads.
 *
 * Usage:
 *   npm run db:fresh -- you@company.com "Your Name"          (asks for DELETE)
 *   npm run db:fresh -- you@company.com "Your Name" --password '...'
 *   CONFIRM=1 npm run db:fresh -- you@company.com            (non-interactive)
 *   npm run db:fresh -- you@company.com --keep-files
 *
 * (`--email` / `--name` also work when the script is run with plain `node`.)
 *
 * Without --password a strong one is generated and printed once.
 * Destructive: every row in the database is removed.
 */

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { randomBytes } from "node:crypto";
import net from "node:net";
import path from "node:path";
import readline from "node:readline/promises";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const apiDir = path.join(root, "apps", "api");
const uploadsDir = path.join(apiDir, "uploads");
const apiEnvPath = path.join(apiDir, ".env");

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const value = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
// Positional form: `npm run db:fresh -- you@company.com "Your Name" --confirm`.
// npm swallows `--email`/`--name` as its own config, so positionals are the
// reliable path through `npm run`.
const positionals = args.filter((arg, i) => !arg.startsWith("--") && !args[i - 1]?.startsWith("--"));

const email = (value("email") ?? process.env.BOOTSTRAP_OWNER_EMAIL ?? positionals[0] ?? "")
  .trim()
  .toLowerCase();
const name = (value("name") ?? process.env.BOOTSTRAP_OWNER_NAME ?? positionals[1] ?? "Owner").trim();
const providedPassword = value("password") ?? process.env.BOOTSTRAP_OWNER_PASSWORD;
const confirmed = flag("confirm") || process.env.CONFIRM === "1";
const keepFiles = flag("keep-files");

function parseEnvFile(file) {
  if (!existsSync(file)) return {};
  const out = {};
  for (const raw of readFileSync(file, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let v = line.slice(eq + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    out[key] = v;
  }
  return out;
}

function fail(message) {
  console.error(`\n[db:fresh] ${message}\n`);
  process.exit(1);
}

function portInUse(port, timeoutMs = 800) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port });
    const done = (result) => {
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
  });
}

function run(label, cmd, cmdArgs, extraEnv = {}) {
  console.log(`\n[db:fresh] ${label}`);
  const result = spawnSync(cmd, cmdArgs, {
    cwd: apiDir,
    stdio: "inherit",
    shell: process.platform === "win32",
    env: { ...process.env, ...extraEnv },
  });
  if (result.status !== 0) fail(`${label} failed (exit ${result.status ?? "unknown"})`);
}

async function main() {
  if (process.env.NODE_ENV === "production") {
    fail("Refusing to run with NODE_ENV=production. This tool drops the whole database.");
  }
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    fail(
      "Pass the owner login as the first argument:\n\n" +
        '  npm run db:fresh -- you@company.com "Your Name"\n'
    );
  }

  const env = parseEnvFile(apiEnvPath);
  if (!env.DATABASE_URL) fail("apps/api/.env has no DATABASE_URL — run `npm run setup` first.");
  if (!env.JWT_SECRET) fail("apps/api/.env has no JWT_SECRET — run `npm run setup` first.");

  if (!confirmed) {
    if (!process.stdin.isTTY) {
      fail(
        "This DELETES every row in the database and every uploaded file.\n" +
          "Non-interactive shell: set CONFIRM=1 to proceed.\n\n" +
          `  CONFIRM=1 npm run db:fresh -- ${email} "${name}"\n`
      );
    }
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const answer = (await rl.question(
      `\nThis DELETES every row in the database and every uploaded file.\n` +
        `Type DELETE to continue: `
    )).trim();
    rl.close();
    if (answer !== "DELETE") fail("Aborted — nothing was changed.");
  }

  if (await portInUse(4000)) {
    fail("The API is still running on :4000. Stop `npm run dev` first, then re-run.");
  }

  const password = providedPassword ?? randomBytes(18).toString("base64url");
  if (password.length < 12) fail("--password must be at least 12 characters.");

  console.log("[db:fresh] Target database:", env.DATABASE_URL.replace(/:\/\/[^@]+@/, "://***@"));

  run(
    "Dropping the schema and replaying migrations (no demo seed)",
    "npx",
    ["prisma", "migrate", "reset", "--force", "--skip-seed"]
  );

  run("Creating roles, chart of accounts, reference data and the owner login", "npx", [
    "tsx",
    "prisma/bootstrap.ts",
  ], {
    BOOTSTRAP_OWNER_EMAIL: email,
    BOOTSTRAP_OWNER_PASSWORD: password,
    BOOTSTRAP_OWNER_NAME: name,
  });

  if (!keepFiles) {
    let removed = 0;
    if (existsSync(uploadsDir)) {
      for (const entry of readdirSync(uploadsDir)) {
        if (entry === ".gitkeep") continue;
        const target = path.join(uploadsDir, entry);
        rmSync(target, { recursive: true, force: true });
        removed++;
      }
    }
    console.log(`\n[db:fresh] Uploaded files removed: ${removed} entr${removed === 1 ? "y" : "ies"}`);
  }

  console.log("\n==================================================");
  console.log("  Clean install ready");
  console.log("==================================================");
  console.log(`  Login:    ${email}`);
  if (providedPassword) {
    console.log("  Password: (the one you passed with --password)");
  } else {
    console.log(`  Password: ${password}`);
    console.log("            ^ shown once — store it in a password manager now");
  }
  console.log("  Web:      http://localhost:3000");
  console.log("  API:      http://localhost:4000/api");
  console.log("==================================================\n");
}

main().catch((error) => fail(error?.stack ?? String(error)));
