#!/usr/bin/env node
/**
 * backup.mjs — one self-contained backup: PostgreSQL dump + uploaded files +
 * the two secrets that must survive a move to another server.
 *
 * Output layout (default `E:\zoolyum-backups` on Windows, `~/zoolyum-backups`
 * elsewhere):
 *
 *   zoolyum-backups/
 *     2026-11-22_21-00-03/
 *       zoolyum-os.dump      pg_dump custom format (pg_restore)
 *       uploads.tgz          apps/api/uploads
 *       secrets.env          JWT_SECRET + FILE_URL_SECRET (keep private)
 *       manifest.json        sizes, sha256, git commit
 *     backup.log
 *
 * Env overrides:
 *   BACKUP_DIR     destination root
 *   BACKUP_KEEP_DAYS  retention in days (default 30)
 *   PG_CONTAINER   postgres container name (default zoolyum-postgres)
 *
 * Usage:
 *   npm run backup
 */

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  createWriteStream,
  createReadStream,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
  appendFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const apiDir = path.join(root, "apps", "api");
const uploadsDir = path.join(apiDir, "uploads");
const apiEnvPath = path.join(apiDir, ".env");

const keepDays = Number(process.env.BACKUP_KEEP_DAYS ?? 30);
const backupRoot =
  process.env.BACKUP_DIR ??
  (process.platform === "win32"
    ? path.join(path.parse(root).root, "zoolyum-backups")
    : path.join(os.homedir(), "zoolyum-backups"));

const stamp = new Date()
  .toISOString()
  .replace(/T/, "_")
  .replace(/:/g, "-")
  .replace(/\..+$/, "");
const targetDir = path.join(backupRoot, stamp);
const logPath = path.join(backupRoot, "backup.log");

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

function log(message) {
  const line = `[${new Date().toISOString()}] ${message}`;
  console.log(line);
  try {
    appendFileSync(logPath, `${line}\n`);
  } catch {
    /* logging must never fail the backup */
  }
}

function run(cmd, args, { cwd = root, capture = false } = {}) {
  return new Promise((resolve, reject) => {
    // shell:false — the project lives under a path with a space ("E:\open code"),
    // and a shell would split it into two arguments.
    const child = spawn(cmd, args, {
      cwd,
      stdio: ["ignore", capture ? "pipe" : "ignore", "pipe"],
    });
    let out = "";
    let err = "";
    if (capture) child.stdout.on("data", (chunk) => (out += chunk.toString()));
    child.stderr.on("data", (chunk) => (err += chunk.toString()));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve(out);
      else reject(new Error(`${cmd} ${args.join(" ")} failed (${code}): ${err.trim()}`));
    });
  });
}

/** Stream a command's stdout into a file, so a multi-GB dump never sits in RAM. */
function streamToFile(cmd, args, file) {
  return new Promise((resolve, reject) => {
    const partial = `${file}.partial`;
    const out = createWriteStream(partial);
    const child = spawn(cmd, args, {
      cwd: root,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let err = "";
    child.stdout.pipe(out);
    child.stderr.on("data", (chunk) => (err += chunk.toString()));
    child.on("error", reject);
    child.on("close", (code) => {
      out.end(() => {
        if (code !== 0) {
          rmSync(partial, { force: true });
          return reject(new Error(`${cmd} failed (${code}): ${err.trim()}`));
        }
        renameSync(partial, file);
        resolve();
      });
    });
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

async function describe(file) {
  return { file: path.basename(file), bytes: statSync(file).size, sha256: await sha256(file) };
}

async function dumpDatabase(dest) {
  const container = process.env.PG_CONTAINER ?? "zoolyum-postgres";
  const env = parseEnvFile(apiEnvPath);
  let dbName = "zoolyum_os";
  let dbUser = "zoolyum";
  try {
    const parsed = new URL(env.DATABASE_URL ?? "");
    dbName = parsed.pathname.replace(/^\//, "") || dbName;
    dbUser = decodeURIComponent(parsed.username) || dbUser;
  } catch {
    /* keep the defaults */
  }

  // Preferred: pg_dump inside the running container (no local client needed,
  // and it always matches the server version).
  try {
    await run("docker", ["inspect", container], { capture: true });
    await streamToFile(
      "docker",
      ["exec", container, "pg_dump", "-U", dbUser, "-d", dbName, "-Fc"],
      dest
    );
    return "docker";
  } catch (error) {
    log(`container dump unavailable (${error.message.split("\n")[0]}) — trying local pg_dump`);
  }

  if (!env.DATABASE_URL) throw new Error("No DATABASE_URL in apps/api/.env and no container to dump from");
  await streamToFile("pg_dump", ["-Fc", `--dbname=${env.DATABASE_URL}`], dest);
  return "pg_dump";
}

async function archiveUploads(dest) {
  if (!existsSync(uploadsDir)) return false;
  // tar ships with Windows 10+ and every Linux; no extra dependency.
  await run("tar", ["-czf", dest, "-C", apiDir, "uploads"]);
  return true;
}

function prune() {
  if (!existsSync(backupRoot)) return 0;
  const cutoff = Date.now() - keepDays * 24 * 60 * 60 * 1000;
  let removed = 0;
  for (const entry of readdirSync(backupRoot)) {
    if (!/^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/.test(entry)) continue;
    const dir = path.join(backupRoot, entry);
    if (statSync(dir).mtimeMs < cutoff) {
      rmSync(dir, { recursive: true, force: true });
      removed++;
    }
  }
  return removed;
}

async function main() {
  mkdirSync(targetDir, { recursive: true });
  log(`backup started → ${targetDir}`);

  const env = parseEnvFile(apiEnvPath);
  if (!env.DATABASE_URL) throw new Error("apps/api/.env is missing DATABASE_URL");
  if (!env.JWT_SECRET) throw new Error("apps/api/.env is missing JWT_SECRET");

  const dumpFile = path.join(targetDir, "zoolyum-os.dump");
  const dumper = await dumpDatabase(dumpFile);
  log(`database dumped via ${dumper}: ${statSync(dumpFile).size} bytes`);

  const uploadsFile = path.join(targetDir, "uploads.tgz");
  const hasUploads = await archiveUploads(uploadsFile);
  log(hasUploads ? `uploads archived: ${statSync(uploadsFile).size} bytes` : "no uploads directory");

  // The two secrets a move to another server must keep: JWT_SECRET so existing
  // sessions stay valid, FILE_URL_SECRET so already-shared file links keep
  // working. Treat this file like a password.
  writeFileSync(
    path.join(targetDir, "secrets.env"),
    [
      "# Zoolyum OS secrets — keep private, do not commit, do not email.",
      `JWT_SECRET=${env.JWT_SECRET}`,
      `FILE_URL_SECRET=${env.FILE_URL_SECRET ?? ""}`,
      "",
    ].join("\n"),
    { mode: 0o600 }
  );

  let gitCommit = "unknown";
  try {
    gitCommit = (await run("git", ["rev-parse", "--short", "HEAD"], { capture: true })).trim();
  } catch {
    /* not a git checkout */
  }

  const manifest = {
    createdAt: new Date().toISOString(),
    host: os.hostname(),
    platform: `${process.platform} ${process.arch}`,
    node: process.version,
    gitCommit,
    database: await describe(dumpFile),
    uploads: hasUploads ? await describe(uploadsFile) : null,
  };
  writeFileSync(path.join(targetDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);

  const pruned = prune();
  log(`backup complete${pruned ? ` — pruned ${pruned} old backup(s)` : ""}`);
  console.log(`\nBackup folder: ${targetDir}\n`);
}

main().catch((error) => {
  log(`BACKUP FAILED: ${error.message}`);
  process.exit(1);
});
