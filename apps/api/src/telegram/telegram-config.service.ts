import { BadRequestException, Injectable, Logger } from "@nestjs/common";
import { randomBytes } from "crypto";
import { PrismaService } from "../prisma/prisma.service";
import { decryptSecret, encryptSecret } from "../common/crypto";

export const TG_PROVIDER_NAME = "telegram";

export type TgMode = "mock" | "live";

export type TgAuto = {
  /** Mirror every in-app notification to Telegram. */
  notifications: boolean;
  /** Task assigned / completed / overdue / mentioned. */
  tasks: boolean;
  /** Meeting invites, reschedules, cancellations and reminders. */
  meetings: boolean;
  /** Project assignment, status and deadline changes. */
  projects: boolean;
  /** Client owner handover and client updates. */
  clients: boolean;
  /** Invoice / payment events. */
  finance: boolean;
  /** 24h + 60m reminders for scheduled lead meetings. */
  meetingReminder: boolean;
  /** 08:30 personal agenda (meetings, open tasks, leave). */
  dailyAgenda: boolean;
  /** 25th-of-month payroll run reminder to Owner / HR. */
  payrollReminder: boolean;
  /** Weekly owner digest (headcount, attendance, utilisation, cost). */
  weeklyDigest: boolean;
  /** Missing check-in / check-out nudges to the employee and their manager. */
  attendanceNudge: boolean;
  /** Mention the person in the company group when they get a notification. */
  groupMentions: boolean;
};

export type TgSettings = {
  enabled: boolean;
  mode: TgMode;
  /** false on a server without a public HTTPS URL (dev) — the bot long-polls. */
  useWebhook: boolean;
  botName: string;
  /** Title of the connected company group (cosmetic in the Control panel). */
  groupTitle: string;
  auto: TgAuto;
};

export type TgSecrets = {
  botToken?: string;
  webhookSecret?: string;
  /** Company group chat id (negative number for groups). */
  defaultChatId?: string;
};

export type TgConfig = TgSettings & TgSecrets;

const DEFAULT_SETTINGS: TgSettings = {
  enabled: false,
  mode: "mock",
  useWebhook: false,
  botName: "",
  groupTitle: "",
  auto: {
    notifications: true,
    tasks: true,
    meetings: true,
    projects: true,
    clients: true,
    finance: true,
    meetingReminder: true,
    dailyAgenda: true,
    payrollReminder: true,
    weeklyDigest: true,
    attendanceNudge: true,
    groupMentions: false,
  },
};

/** BotFather tokens look like `123456789:AAH...` — a pasted email is never one. */
export const TG_TOKEN_RE = /^\d{6,}:[A-Za-z0-9_-]{20,}$/;
/** Bot usernames: letters/digits/underscore, 5–32 chars, no @ and no dots. */
export const TG_BOTNAME_RE = /^[A-Za-z][A-Za-z0-9_]{3,31}$/;

type TgCallResult<T = any> = { ok: boolean; result?: T; error?: string; retryAfter?: number; status?: number };

/**
 * Telegram bot credentials + automation switches.
 *
 * Stored in the existing `Integration` row (provider "telegram") with the same
 * AES-256-GCM blob the WhatsApp channel uses, so bot tokens never sit in env
 * files, source or logs. `mock` mode logs every send instead of calling
 * Telegram — the Control panel can be wired up before a token exists.
 */
@Injectable()
export class TelegramConfigService {
  private readonly logger = new Logger("TelegramConfig");
  /** Short-lived cache — the sender reads config on every message. */
  private cached: { at: number; cfg: TgConfig } | null = null;

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Bot API origin. Overridable so a self-hosted Bot API server (or a test
   * double) can be used without touching production URLs.
   */
  private apiBase(): string {
    return (process.env.TELEGRAM_API_BASE?.trim() || "https://api.telegram.org").replace(/\/$/, "");
  }

  /** Bot API origin (honours TELEGRAM_API_BASE for self-hosted/test servers). */
  apiOrigin(): string {
    return this.apiBase();
  }

  private invalidate() {
    this.cached = null;
  }

  async ensureDefaults() {
    let row = await this.prisma.integration.findFirst({ where: { providerName: TG_PROVIDER_NAME } });
    if (!row) {
      row = await this.prisma.integration.create({
        data: {
          providerName: TG_PROVIDER_NAME,
          type: "MESSAGING",
          status: "DISCONNECTED",
          credentialsEnc: encryptSecret(JSON.stringify({ settings: DEFAULT_SETTINGS, secrets: {} })),
        },
      });
    }
    return row;
  }

  private parseBlob(blob: string | null): { settings: TgSettings; secrets: TgSecrets } {
    const raw = decryptSecret(blob);
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        return {
          settings: {
            ...DEFAULT_SETTINGS,
            ...(parsed.settings ?? {}),
            auto: { ...DEFAULT_SETTINGS.auto, ...(parsed.settings?.auto ?? {}) },
          },
          secrets: parsed.secrets ?? {},
        };
      } catch {
        // fall through to defaults
      }
    }
    return { settings: { ...DEFAULT_SETTINGS, auto: { ...DEFAULT_SETTINGS.auto } }, secrets: {} };
  }

  async getConfig(force = false): Promise<TgConfig> {
    if (!force && this.cached && Date.now() - this.cached.at < 15_000) return this.cached.cfg;
    const row = await this.ensureDefaults();
    const { settings, secrets } = this.parseBlob(row.credentialsEnc);
    // Env fallback keeps the pre-existing portal bot working: an install that
    // only ever set TELEGRAM_BOT_TOKEN must not need a database edit. The DB
    // value always wins when both exist.
    const envToken = process.env.TELEGRAM_BOT_TOKEN?.trim() || undefined;
    const envBot = process.env.TELEGRAM_BOT_USERNAME?.trim()?.replace(/^@/, "") || undefined;
    const cfg: TgConfig = {
      ...settings,
      // A pasted email in the bot-name field is not a Telegram username; fall
      // back to env or empty instead of building an unusable t.me link.
      botName: TG_BOTNAME_RE.test(settings.botName) ? settings.botName : envBot ?? "",
      ...secrets,
      botToken: secrets.botToken || envToken,
      webhookSecret: secrets.webhookSecret || process.env.TELEGRAM_WEBHOOK_SECRET?.trim() || undefined,
    };
    this.cached = { at: Date.now(), cfg };
    return cfg;
  }

  /** Owner-facing view — secrets are never returned, only "is it set". */
  async getPublicConfig() {
    const cfg = await this.getConfig(true);
    const [links, logs] = await Promise.all([
      this.prisma.telegramLink.count({ where: { isActive: true } }),
      this.prisma.telegramMessageLog.count(),
    ]);
    const token = cfg.botToken ?? "";
    return {
      enabled: cfg.enabled,
      mode: cfg.mode,
      useWebhook: cfg.useWebhook,
      botName: cfg.botName ?? "",
      botUsername: cfg.botName ?? "",
      groupTitle: cfg.groupTitle ?? "",
      groupChatId: cfg.defaultChatId ?? "",
      groupMentions: !!cfg.auto.groupMentions,
      auto: cfg.auto,
      botTokenSet: !!token,
      botTokenValidFormat: !token || TG_TOKEN_RE.test(token),
      webhookSecretSet: !!cfg.webhookSecret,
      defaultChatId: cfg.defaultChatId ?? "",
      apiBase: this.apiBase(),
      linkedChats: links,
      messagesSent: logs,
    };
  }

  async updateConfig(body: any, actorId?: string) {
    const row = await this.ensureDefaults();
    const current = this.parseBlob(row.credentialsEnc);
    const nextMode: TgMode = (body.mode ?? current.settings.mode) === "live" ? "live" : "mock";
    const settings: TgSettings = {
      enabled: body.enabled ?? current.settings.enabled,
      mode: nextMode,
      useWebhook: body.useWebhook ?? current.settings.useWebhook,
      botName: current.settings.botName,
      groupTitle: (body as any).groupTitle ?? current.settings.groupTitle ?? "",
      auto: { ...current.settings.auto, ...(body.auto ?? {}) },
    };
    const secrets: TgSecrets = { ...current.secrets };
    // An untouched masked input submits "" — keep the stored secret in that case.
    for (const k of ["botToken", "webhookSecret", "defaultChatId"] as const) {
      const v = (body as any)[k];
      if (typeof v === "string" && v.trim().length > 0) secrets[k] = v.trim();
      if (v === null) delete secrets[k];
    }

    if (secrets.defaultChatId && !/^-?\d{4,}$/.test(secrets.defaultChatId)) {
      throw new BadRequestException("Group chat id must be a number like -1001234567890");
    }

    const explicitToken = typeof (body as any).botToken === "string" && (body as any).botToken.trim() ? (body as any).botToken.trim() : undefined;
    if (explicitToken && !TG_TOKEN_RE.test(explicitToken)) {
      throw new BadRequestException(
        "That does not look like a bot token. Copy the full token from @BotFather — it looks like 123456789:AAH… and contains a colon."
      );
    }

    // Verify a live token before saving it: a typo used to save happily and
    // every later send failed with an opaque 404.
    const effectiveToken = explicitToken ?? secrets.botToken ?? process.env.TELEGRAM_BOT_TOKEN?.trim();
    // A freshly pasted token is always verified (even in mock mode) so the bot
    // username is filled in and a typo never saves. Enabling live mode later
    // re-verifies whatever is stored.
    const wantsVerify = !!explicitToken || (nextMode === "live" && body.enabled === true);
    if (wantsVerify) {
      if (!effectiveToken) {
        throw new BadRequestException("Live mode needs a bot token. Create a bot with @BotFather and paste the token here.");
      }
      if (!TG_TOKEN_RE.test(effectiveToken)) {
        throw new BadRequestException("The saved bot token has an invalid format. Paste the full token from @BotFather.");
      }
      const me = await this.callBot<{ id: number; username: string; first_name: string }>(effectiveToken, "getMe");
      if (!me.ok) {
        throw new BadRequestException(`Telegram rejected the bot token: ${me.error ?? "unknown error"}`);
      }
      settings.botName = String(me.result?.username ?? "");
      // First token on a fresh install: switch the channel on in one step. The
      // owner only has to paste the token; no second "enable" click to forget.
      if (!current.secrets.botToken) {
        settings.enabled = true;
        settings.mode = "live";
      }
      await this.callBot(effectiveToken, "setMyCommands", {
        commands: [
          { command: "start", description: "Connect / show commands" },
          { command: "today", description: "My meetings, tasks and check-in" },
          { command: "in", description: "Check in" },
          { command: "out", description: "Check out" },
          { command: "who", description: "Who is in the office now" },
          { command: "id", description: "Show this chat's id" },
          { command: "pause", description: "Mute notifications" },
          { command: "resume", description: "Unmute notifications" },
          { command: "help", description: "Command list" },
        ],
      });
    } else if ((body as any).botName !== undefined) {
      const name = String((body as any).botName ?? "").trim().replace(/^@/, "");
      if (name && !TG_BOTNAME_RE.test(name)) {
        throw new BadRequestException("Bot username must look like zoolyum_hr_bot — no @, spaces or email addresses.");
      }
      if (!secrets.botToken || name) settings.botName = name;
    }

    // Webhook mode fails closed without a secret; mint one instead of forcing
    // the owner to invent a random string.
    if (!secrets.webhookSecret) secrets.webhookSecret = randomBytes(24).toString("hex");

    await this.prisma.integration.update({
      where: { id: row.id },
      data: {
        credentialsEnc: encryptSecret(JSON.stringify({ settings, secrets })),
        status: settings.enabled ? "CONNECTED" : "DISCONNECTED",
        connectedById: actorId ?? row.connectedById,
        connectedAt: settings.enabled ? new Date() : row.connectedAt,
      },
    });
    this.invalidate();
    return this.getPublicConfig();
  }

  /** Raw Bot API call with an explicit token (used for verification). */
  private async callBot<T = any>(token: string, method: string, payload?: Record<string, any>): Promise<TgCallResult<T>> {
    try {
      const res = await fetch(`${this.apiBase()}/bot${token}/${method}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: payload ? JSON.stringify(payload) : undefined,
      });
      const data: any = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        return {
          ok: false,
          status: res.status,
          error: data?.description ?? `Telegram responded ${res.status}`,
          retryAfter: data?.parameters?.retry_after,
        };
      }
      return { ok: true, status: res.status, result: data.result as T };
    } catch (e: any) {
      return { ok: false, error: e?.message ?? "Network error reaching Telegram" };
    }
  }

  /** Raw Bot API call — the only place the stored token is concatenated into a URL. */
  async api<T = any>(method: string, payload?: Record<string, any>): Promise<TgCallResult<T>> {
    const cfg = await this.getConfig();
    if (!cfg.botToken) return { ok: false, error: "Bot token not configured" };
    if (!TG_TOKEN_RE.test(cfg.botToken)) {
      return { ok: false, error: "Bot token format is invalid — paste the token from @BotFather in Control → Telegram." };
    }
    return this.callBot<T>(cfg.botToken, method, payload);
  }

  async testConnection() {
    const cfg = await this.getConfig(true);
    if (cfg.mode === "mock") {
      return { ok: true, mode: "mock" as const, detail: "Mock mode — no Telegram call made. Sends are logged, not delivered." };
    }
    if (!cfg.botToken) return { ok: false, mode: "live" as const, detail: "Bot token is required for live mode." };
    if (!TG_TOKEN_RE.test(cfg.botToken)) {
      return { ok: false, mode: "live" as const, detail: "The saved token is not a BotFather token (missing the 123456:AA… shape). Paste it again." };
    }
    const r = await this.callBot<{ id: number; username: string; first_name: string }>(cfg.botToken, "getMe");
    if (!r.ok) return { ok: false, mode: "live" as const, detail: r.error ?? "getMe failed" };
    const bot = r.result!;
    return {
      ok: true,
      mode: "live" as const,
      bot: { id: bot.id, username: bot.username, name: bot.first_name },
      detail: `Connected as @${bot.username} (${bot.first_name})`,
    };
  }

  /** Register the webhook. Telegram only accepts public HTTPS on 443/80/88/8443. */
  async setWebhook(publicUrl: string) {
    const cfg = await this.getConfig(true);
    if (!cfg.botToken) return { ok: false, detail: "Save a bot token first." };
    if (!publicUrl.startsWith("https://")) {
      return { ok: false, detail: "Webhook URL must be public HTTPS (Telegram rejects http/localhost)." };
    }
    // A missing secret would make the webhook controller reject every update.
    if (!cfg.webhookSecret) {
      await this.updateConfig({ webhookSecret: randomBytes(24).toString("hex") } as any);
      cfg.webhookSecret = (await this.getConfig(true)).webhookSecret;
    }
    const payload: Record<string, any> = {
      url: `${publicUrl.replace(/\/+$/, "")}/api/telegram/webhook`,
      allowed_updates: ["message", "callback_query", "my_chat_member"],
      drop_pending_updates: true,
    };
    if (cfg.webhookSecret) payload.secret_token = cfg.webhookSecret;
    const r = await this.api("setWebhook", payload);
    if (!r.ok) return { ok: false, detail: r.error ?? "setWebhook failed" };
    await this.updateConfig({ useWebhook: true } as any);
    return { ok: true, detail: `Webhook registered at ${payload.url}` };
  }

  async deleteWebhook() {
    const r = await this.api("deleteWebhook", { drop_pending_updates: false });
    if (r.ok) await this.updateConfig({ useWebhook: false } as any);
    return r;
  }

  async webhookInfo() {
    const r = await this.api<any>("getWebhookInfo");
    return r.ok ? r.result : { error: r.error };
  }

  /** Safe for log lines: never echoes the token. */
  mask(): string {
    return "••••••••";
  }
}
