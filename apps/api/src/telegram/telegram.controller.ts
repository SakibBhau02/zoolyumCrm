import { Body, BadRequestException, Controller, Delete, Get, Param, Patch, Post, Query } from "@nestjs/common";
import { CurrentUser } from "../common/decorators/current-user.decorator";
import { Roles } from "../common/decorators/roles.decorator";
import { TelegramConfigService } from "./telegram-config.service";
import { TelegramLinkService } from "./telegram-link.service";
import { TelegramPollingService } from "./telegram-polling.service";
import { TelegramSenderService } from "./telegram-sender.service";
import { PrismaService } from "../prisma/prisma.service";
import { RequirePermission } from "../common/decorators/require-permission.decorator";

const ADMIN_ROLES = ["Owner", "CONTROL"];
const MAX_BROADCAST = 3600;

/**
 * Control-panel surface for the Telegram channel. Mirrors the WhatsApp tab:
 * credentials live server-side, the UI only ever learns whether they are set.
 */
@RequirePermission("CONTROL")
@Controller("control/telegram")
export class TelegramController {
  constructor(
    private readonly config: TelegramConfigService,
    private readonly links: TelegramLinkService,
    private readonly sender: TelegramSenderService,
    private readonly polling: TelegramPollingService,
    private readonly prisma: PrismaService
  ) {}

  @Get("config")
  @Roles(...ADMIN_ROLES)
  async getConfig() {
    const cfg = await this.config.getPublicConfig();
    return { ...cfg, polling: this.polling.status() };
  }

  @Patch("config")
  @Roles(...ADMIN_ROLES)
  async updateConfig(@Body() body: any, @CurrentUser() user: any) {
    const cfg = await this.config.updateConfig(body, user?.sub);
    // Apply transport changes without a restart.
    const transport = await this.polling.sync().catch(() => null);
    return { ...cfg, transport, polling: this.polling.status() };
  }

  @Post("test-connection")
  @Roles(...ADMIN_ROLES)
  testConnection() {
    return this.config.testConnection();
  }

  @Post("test-send")
  @Roles(...ADMIN_ROLES)
  async testSend(@Body() body: { chatId?: string; text?: string }) {
    const cfg = await this.config.getConfig();
    const chatId = body?.chatId?.trim() || cfg.defaultChatId || "";
    if (!chatId) return { ok: false, detail: "No chat id — link a chat first or set a default group." };
    const r = await this.sender.send({
      chatId,
      kind: "test",
      title: "Test message",
      text: body?.text?.trim() || "✅ <b>Zoolyum OS</b> — Telegram channel is working.",
    });
    return r.ok ? { ok: true, detail: r.mock ? "Mock mode — logged, not delivered to Telegram." : "Message sent." } : { ok: false, detail: r.error ?? r.skipped ?? "Send failed" };
  }

  @Post("webhook")
  @Roles(...ADMIN_ROLES)
  setWebhook(@Body() body: { publicUrl: string }) {
    return this.config.setWebhook(body?.publicUrl ?? "");
  }

  @Delete("webhook")
  @Roles(...ADMIN_ROLES)
  async deleteWebhook() {
    const r = await this.config.deleteWebhook();
    await this.polling.sync().catch(() => null);
    return r;
  }

  @Get("webhook-info")
  @Roles(...ADMIN_ROLES)
  webhookInfo() {
    return this.config.webhookInfo();
  }

  @Post("polling/sync")
  @Roles(...ADMIN_ROLES)
  async syncPolling() {
    await this.polling.sync();
    return this.polling.status();
  }

  // ── Company group ──────────────────────────────────────────────────────

  /**
   * Current group connection. `getChat` gives a live title/member count when a
   * token exists — the UI uses it to prove the saved id still points at a real
   * group (a bot kicked out of the group is the common failure).
   */
  @Get("group")
  @Roles(...ADMIN_ROLES)
  async group() {
    const cfg = await this.config.getConfig(true);
    const chatId = cfg.defaultChatId ?? "";
    if (!chatId) return { connected: false, chatId: "", title: cfg.groupTitle ?? "", mentions: !!cfg.auto.groupMentions };
    const info = await this.config.api<any>("getChat", { chat_id: chatId });
    return {
      connected: true,
      chatId,
      title: cfg.groupTitle || info.result?.title || "",
      mentions: !!cfg.auto.groupMentions,
      info: info.ok
        ? { type: info.result?.type, title: info.result?.title, username: info.result?.username ?? null }
        : { error: info.error ?? "Could not read the group" },
    };
  }

  /** Set the group by hand (normally `/start` inside the group does this). */
  @Post("group")
  @Roles(...ADMIN_ROLES)
  async setGroup(@Body() body: { chatId?: string; title?: string; mentions?: boolean }) {
    const chatId = String(body?.chatId ?? "").trim();
    if (!/^-?\d{4,}$/.test(chatId)) throw new BadRequestException("Group chat id must be a number like -1001234567890");
    const info = await this.config.api<any>("getChat", { chat_id: chatId });
    if (!info.ok) {
      return { ok: false, detail: info.error ?? "Telegram could not find that chat. Add the bot to the group first." };
    }
    const title = String(body?.title ?? info.result?.title ?? "").trim();
    await this.config.updateConfig({
      defaultChatId: chatId,
      groupTitle: title,
      ...(body?.mentions !== undefined ? { auto: { groupMentions: !!body.mentions } } : {}),
    } as any);
    return { ok: true, chatId, title, detail: `Group connected: ${title || chatId}` };
  }

  @Delete("group")
  @Roles(...ADMIN_ROLES)
  async clearGroup() {
    await this.config.updateConfig({ defaultChatId: null, groupTitle: "" } as any);
    return { ok: true, detail: "Company group disconnected." };
  }

  /**
   * Broadcast to the company group, optionally @mentioning selected staff (or
   * everyone). Mentions use the numeric Telegram id, so they work even when a
   * person never set a @username.
   */
  @Post("group/send")
  @Roles(...ADMIN_ROLES)
  async groupSend(@Body() body: { text?: string; mentionLinkIds?: string[]; mentionAll?: boolean; chatId?: string }) {
    const text = String(body?.text ?? "").trim();
    if (!text) throw new BadRequestException("Message text is required");
    if (text.length > 3000) throw new BadRequestException("Keep the broadcast under 3000 characters");
    const cfg = await this.config.getConfig(true);
    const chatId = String(body?.chatId ?? "").trim() || cfg.defaultChatId || "";
    if (!chatId) return { ok: false, detail: "Connect a company group first (Control → Telegram → Company group)." };

    const wantAll = !!body?.mentionAll;
    const ids = Array.isArray(body?.mentionLinkIds) ? body!.mentionLinkIds!.filter((v) => typeof v === "string") : [];
    let mentions: string[] = [];
    if (wantAll || ids.length) {
      const rows = await this.prisma.telegramLink.findMany({
        where: { isActive: true, ...(wantAll ? {} : { id: { in: ids } }) },
        select: { id: true, chatId: true, firstName: true, user: { select: { name: true } }, employee: { select: { name: true } } },
        take: 40,
      });
      mentions = rows.map((r) => TelegramSenderService.mention(r.chatId, r.employee?.name ?? r.user?.name ?? r.firstName ?? "teammate"));
    }
    const finalText = mentions.length ? `${text}\n\n${mentions.join(" ")}` : text;
    if (finalText.length > MAX_BROADCAST) throw new BadRequestException("Too many mentions — mention fewer people.");

    const r = await this.sender.send({ chatId, text: finalText, kind: "group-broadcast", title: "Group broadcast" });
    return r.ok
      ? { ok: true, detail: r.mock ? "Mock mode — logged, not delivered." : `Sent to the group${mentions.length ? ` with ${mentions.length} mention(s)` : ""}.`, messageId: r.messageId }
      : { ok: false, detail: r.error ?? r.skipped ?? "Send failed" };
  }

  /** Direct message to one linked person from the Control panel. */
  @Post("dm/send")
  @Roles(...ADMIN_ROLES)
  async directSend(@Body() body: { userId?: string; employeeId?: string; text?: string }) {
    const text = String(body?.text ?? "").trim();
    if (!text) throw new BadRequestException("Message text is required");
    const chatId = body?.userId
      ? await this.sender.chatForUser(body.userId)
      : body?.employeeId
        ? await this.sender.chatForEmployee(body.employeeId)
        : null;
    if (!chatId) return { ok: false, detail: "That person has not linked Telegram yet." };
    const r = await this.sender.send({ chatId, text, kind: "direct", title: "Direct message" });
    return r.ok
      ? { ok: true, detail: r.mock ? "Mock mode — logged, not delivered." : "Message delivered.", messageId: r.messageId }
      : { ok: false, detail: r.error ?? r.skipped ?? "Send failed" };
  }

  /** Linked staff, used by the mention and direct-message pickers. */
  @Get("staff")
  @Roles(...ADMIN_ROLES)
  async staff() {
    return this.prisma.telegramLink.findMany({
      where: { isActive: true },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        chatId: true,
        username: true,
        firstName: true,
        userId: true,
        employeeId: true,
        user: { select: { id: true, name: true, email: true } },
        employee: { select: { id: true, name: true, roleTitle: true } },
      },
    });
  }

  /**
   * Every active employee with their Telegram reach: whether a login exists and
   * whether that login linked a chat. This is what the Control panel shows so
   * an owner can see exactly who would receive a task/meeting DM.
   */
  @Get("reach")
  @Roles(...ADMIN_ROLES)
  async reach() {
    const employees = await this.prisma.employee.findMany({
      where: { employmentStatus: { not: "EXITED" } },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        roleTitle: true,
        department: true,
        user: { select: { id: true, name: true, email: true } },
        telegramLink: { select: { chatId: true, username: true, isActive: true, firstName: true } },
      },
    });
    return employees.map((e) => {
      const link = e.telegramLink;
      return {
        employeeId: e.id,
        name: e.name,
        roleTitle: e.roleTitle,
        department: e.department,
        userId: e.user?.id ?? null,
        hasLogin: !!e.user,
        linked: !!link?.isActive,
        username: link?.username ?? null,
        telegramName: link?.firstName ?? null,
      };
    });
  }

  /**
   * Mint a one-time deep link for a person. HR is allowed here (not just
   * Owner/CONTROL) because onboarding staff is an HR task.
   */
  @Post("link-code")
  @Roles("Owner", "HR/Admin", "CONTROL")
  async linkCode(@Body() body: { employeeId?: string; userId?: string }) {
    const code = await this.links.createCode({ employeeId: body?.employeeId, userId: body?.userId });
    const cfg = await this.config.getConfig();
    const bot = cfg.botName?.replace(/^@/, "") ?? "";
    return {
      code: code.code,
      expiresAt: code.expiresAt,
      ttlMinutes: code.ttlMinutes,
      deepLink: bot ? `https://t.me/${bot}?start=${code.code}` : null,
      botName: bot || null,
    };
  }

  @Get("link")
  @Roles("Owner", "HR/Admin", "CONTROL")
  async linkFor(@Query("employeeId") employeeId: string) {
    if (!employeeId) throw new BadRequestException("employeeId is required");
    const link = await this.prisma.telegramLink.findUnique({
      where: { employeeId },
      select: { id: true, chatId: true, username: true, firstName: true, isActive: true, createdAt: true },
    });
    return link ?? null;
  }

  @Get("links")
  @Roles(...ADMIN_ROLES)
  listLinks() {
    return this.links.list();
  }

  @Delete("links/:id")
  @Roles(...ADMIN_ROLES)
  removeLink(@Param("id") id: string) {
    return this.prisma.telegramLink.delete({ where: { id } }).then(() => ({ ok: true })).catch(() => ({ ok: false }));
  }

  @Get("logs")
  @Roles(...ADMIN_ROLES)
  logs(@Query("take") take?: string) {
    const n = Math.min(Math.max(Number(take) || 30, 1), 200);
    return this.prisma.telegramMessageLog.findMany({ orderBy: { createdAt: "desc" }, take: n });
  }
}
