#!/usr/bin/env node
/**
 * restore.mjs — restore a backup produced by `npm run backup`.
 *
 * Steps:
 *   1. Verifies the manifest hashes (a corrupt dump is caught before the drop).
 *   2. Refuses while the API is listening on :4000.
 *   3. Drops and recreates the database, then `pg_restore`s the dump.
 *   4. Replaces apps/api/uploads with the archived files.
 *   5. `prisma migrate deploy` for any migration added after the backup.
 *
 * Usage:
 *   npm run db:restore                     # newest backup in the default folder
 *   npm run db:restore -- --from "E:\zoolyum-backups\2026-11-22_21-00-03"
 *   npm run db:restore -- --list
 *
 * Destructive: the current database and uploads are replaced.
 */

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  createReadStream,
  existsSync,
  readFileSync,
  readdirSync,
  rmSync,
} from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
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

const backupRoot =
  process.env.BACKUP_DIR ??
  (process.platform === "win32"
    ? path.join(path.parse(root).root, "zoolyum-backups")
    : path.join(os.homedir(), "zoolyum-backups"));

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
  console.error(`\n[db:restore] ${message}\n`);
  process.exit(1);
}

function listBackups() {
  if (!existsSync(backupRoot)) return [];
  return readdirSync(backupRoot)
    .filter((entry) => /^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/.test(entry))
    .filter((entry) => existsSync(path.join(backupRoot, entry, "manifest.json")))
    .sort();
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

function run(cmd, cmdArgs, { cwd = root, stdinFile } = {}) {
  return new Promise((resolve, reject) => {
    // shell:false — the project path contains a space ("E:\open code"), which a
    // shell would split into separate arguments.
    const child = spawn(cmd, cmdArgs, {
      cwd,
      stdio: [stdinFile ? "pipe" : "inherit", "inherit", "inherit"],
    });
    if (stdinFile) createReadStream(stdinFile).pipe(child.stdin);
    child.on("error", reject);
    child.on("close", (code) =>
      code === 0 ? resolve() : reject(new Error(`${cmd} exited with ${code}`))
    );
  });
}

/** Hash without loading the whole file into RAM (dumps can be several GB). */
function sha256(file) {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    const stream = createReadStream(file);
    stream.on("error", reject);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

async function main() {
  if (process.env.NODE_ENV === "production" && !flag("confirm")) {
    fail("Refusing to restore with NODE_ENV=production without --confirm.");
  }

  const backups = listBackups();
  if (flag("list")) {
    if (!backups.length) console.log(`No backups in ${backupRoot}`);
    else backups.forEach((entry) => console.log(path.join(backupRoot, entry)));
    return;
  }

  const from = value("from");
  const source = from ? path.resolve(from) : backups.length ? path.join(backupRoot, backups.at(-1)) : null;
  if (!source || !existsSync(path.join(source, "manifest.json"))) {
    fail(`No backup found. Looked in ${backupRoot}. Pass --from <folder> or run --list.`);
  }

  const manifest = JSON.parse(readFileSync(path.join(source, "manifest.json"), "utf8"));
  const dumpFile = path.join(source, manifest.database.file);
  if (!existsSync(dumpFile)) fail(`Dump missing: ${dumpFile}`);
  if ((await sha256(dumpFile)) !== manifest.database.sha256) {
    fail("Dump checksum does not match the manifest — the file is corrupt, nothing was changed.");
  }
  console.log(`[db:restore] backup: ${source}`);
  console.log(`[db:restore] created: ${manifest.createdAt} (commit ${manifest.gitCommit})`);

  if (await portInUse(4000)) {
    fail("The API is still running on :4000. Stop `npm run dev` first, then re-run.");
  }

  const env = parseEnvFile(apiEnvPath);
  if (!env.DATABASE_URL) fail("apps/api/.env has no DATABASE_URL");

  const parsed = new URL(env.DATABASE_URL);
  const dbName = parsed.pathname.replace(/^\//, "");
  const dbUser = decodeURIComponent(parsed.username);
  const container = process.env.PG_CONTAINER ?? "zoolyum-postgres";

  console.log(`[db:restore] dropping and recreating "${dbName}"`);
  await run("docker", [
    "exec",
    container,
    "psql",
    "-U",
    dbUser,
    "-d",
    "postgres",
    "-v",
    "ON_ERROR_STOP=1",
    "-c",
    `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${dbName}' AND pid <> pg_backend_pid();`,
    "-c",
    `DROP DATABASE IF EXISTS "${dbName}";`,
    "-c",
    `CREATE DATABASE "${dbName}" OWNER "${dbUser}";`,
  ]);

  console.log("[db:restore] restoring dump");
  await run(
    "docker",
    [
      "exec",
      "-i",
      container,
      "pg_restore",
      "-U",
      dbUser,
      "-d",
      dbName,
      "--no-owner",
      "--no-privileges",
      "--single-transaction",
    ],
    { stdinFile: dumpFile }
  );

  if (manifest.uploads) {
    console.log("[db:restore] restoring uploaded files");
    if (existsSync(uploadsDir)) {
      for (const entry of readdirSync(uploadsDir)) {
        if (entry === ".gitkeep") continue;
        rmSync(path.join(uploadsDir, entry), { recursive: true, force: true });
      }
    }
    await run("tar", ["-xzf", path.join(source, manifest.uploads.file), "-C", apiDir]);
  }

  console.log("[db:restore] applying any newer migrations");
  const prismaCli = path.join(root, "node_modules", "prisma", "build", "index.js");
  if (existsSync(prismaCli)) {
    await run(process.execPath, [
      prismaCli,
      "migrate",
      "deploy",
      "--schema",
      path.join(apiDir, "prisma", "schema.prisma"),
    ], { cwd: apiDir });
  } else {
    console.warn("[db:restore] prisma CLI not found — run `npm install` then `npm run db:deploy`.");
  }

  console.log("\nRestore complete.");
  console.log(`Secrets snapshot: ${path.join(source, "secrets.env")}`);
  console.log("If JWT_SECRET / FILE_URL_SECRET there differ from apps/api/.env, decide deliberately:");
  console.log("  - keeping the current one logs everyone out (safe),");
  console.log("  - copying the old one keeps existing sessions and file links working.\n");
}

main().catch((error) => fail(error?.stack ?? String(error)));
