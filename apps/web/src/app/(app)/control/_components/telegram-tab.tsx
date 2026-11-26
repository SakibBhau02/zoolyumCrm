"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Bot, Link2, RefreshCw, Send, Trash2, Zap } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { CardShell, EmptyState, SectionTitle, SkeletonBlock, cn } from "@/components/shared";
import { Btn } from "@/components/table";
import { Field, Input, Select, Textarea } from "@/components/ui";

type Polling = { running: boolean; offset: number };

type Cfg = {
  enabled: boolean;
  mode: "mock" | "live";
  useWebhook: boolean;
  botName: string;
  botUsername: string;
  groupTitle: string;
  groupChatId: string;
  groupMentions: boolean;
  auto: Record<string, boolean>;
  botTokenSet: boolean;
  botTokenValidFormat: boolean;
  webhookSecretSet: boolean;
  defaultChatId: string;
  apiBase: string;
  linkedChats: number;
  messagesSent: number;
  polling?: Polling;
};

type Link = {
  id: string;
  chatId: string;
  username?: string | null;
  firstName?: string | null;
  isActive: boolean;
  userId?: string | null;
  employeeId?: string | null;
  user?: { id: string; name: string; email?: string | null } | null;
  employee?: { id: string; name: string; roleTitle?: string | null } | null;
};

type GroupInfo = { connected: boolean; chatId: string; title: string; mentions: boolean; info?: any };
type Reach = {
  employeeId: string;
  name: string;
  roleTitle?: string | null;
  department?: string | null;
  userId: string | null;
  hasLogin: boolean;
  linked: boolean;
  username?: string | null;
  telegramName?: string | null;
};

const staffName = (l: Link) => l.employee?.name ?? l.user?.name ?? l.firstName ?? l.username ?? l.chatId;

const AUTO_LABELS: [string, string][] = [
  ["notifications", "Mirror every in-app notification"],
  ["tasks", "Task DM — assigned, completed, overdue, mention"],
  ["meetings", "Meeting DM — invite, reschedule, cancel, reminder"],
  ["projects", "Project DM — assignment, status, deadline"],
  ["clients", "Client DM — account owner handover"],
  ["finance", "Invoice / payment DM"],
  ["meetingReminder", "Meeting reminders (24h + 1h)"],
  ["dailyAgenda", "Daily agenda at 08:30"],
  ["attendanceNudge", "Missing check-in / check-out nudges"],
  ["payrollReminder", "Payroll reminder on the 25th"],
  ["weeklyDigest", "Weekly owner digest (Fri 17:00)"],
  ["groupMentions", "Mention people in the company group"],
];

function Switch({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={cn("relative h-5 w-9 shrink-0 rounded-full transition-colors", checked ? "bg-primary" : "bg-muted")}
    >
      <span className={cn("absolute top-0.5 size-4 rounded-full bg-white shadow transition-all", checked ? "left-[18px]" : "left-0.5")} />
    </button>
  );
}

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "rounded-full border px-2.5 py-1 text-micro font-semibold transition-colors",
        active ? "border-primary bg-primary/10 text-primary" : "border-border/60 text-muted-foreground hover:border-primary/40"
      )}
    >
      {children}
    </button>
  );
}

/**
 * Control → Telegram.
 *
 * Bot token lives server-side encrypted, the UI only learns whether it is set
 * and whether it verified. Three things this panel must make obvious:
 *  1. how to create the bot and paste its token,
 *  2. whether the company group is connected,
 *  3. how to broadcast / mention / direct-message from here.
 */
export function TelegramTab({ notify }: { notify: (m: string) => void }) {
  const { user } = useAuth();
  const [cfg, setCfg] = useState<Cfg | null>(null);
  const [group, setGroup] = useState<GroupInfo | null>(null);
  const [form, setForm] = useState({ botToken: "" });
  const [busy, setBusy] = useState(false);
  const [publicUrl, setPublicUrl] = useState("");
  const [links, setLinks] = useState<Link[]>([]);
  const [logs, setLogs] = useState<any[]>([]);
  const [info, setInfo] = useState<any>(null);
  const [groupChatId, setGroupChatId] = useState("");
  const [broadcast, setBroadcast] = useState("");
  const [mentionIds, setMentionIds] = useState<string[]>([]);
  const [mentionAll, setMentionAll] = useState(false);
  const [dmLinkId, setDmLinkId] = useState("");
  const [dmText, setDmText] = useState("");
  const [reach, setReach] = useState<Reach[]>([]);
  const [reachLinks, setReachLinks] = useState<Record<string, { deepLink: string | null; code: string; ttlMinutes: number }>>({});

  const load = useCallback(async () => {
    try {
      const [c, l, g, grp] = await Promise.all([
        apiFetch<Cfg>("/control/telegram/config"),
        apiFetch<Link[]>("/control/telegram/links"),
        apiFetch<any[]>("/control/telegram/logs?take=25"),
        apiFetch<GroupInfo>("/control/telegram/group").catch(() => null),
      ]);
      const r = await apiFetch<Reach[]>("/control/telegram/reach").catch(() => []);
      setCfg(c);
      setLinks((l ?? []).filter((x) => x.isActive));
      setLogs(g ?? []);
      setGroup(grp);
      setReach(r ?? []);
      setGroupChatId(grp?.chatId ?? c.groupChatId ?? "");
      setForm({ botToken: "" });
    } catch (e: any) {
      notify(e.message ?? "Could not load Telegram settings");
    }
  }, [notify]);

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (publicUrl === "" && typeof window !== "undefined") setPublicUrl(window.location.origin.replace(":3000", ":4000"));
  }, [publicUrl]);

  const staff = useMemo(() => links.filter((l) => l.isActive), [links]);

  if (!cfg) return <div className="flex flex-col gap-2">{[...Array(4)].map((_, i) => <SkeletonBlock key={i} className="h-16" />)}</div>;

  const save = async (patch: Record<string, any> = {}) => {
    setBusy(true);
    try {
      const next = await apiFetch<Cfg>("/control/telegram/config", {
        method: "PATCH",
        body: JSON.stringify({
          enabled: patch.enabled ?? cfg.enabled,
          mode: patch.mode ?? cfg.mode,
          useWebhook: patch.useWebhook ?? cfg.useWebhook,
          auto: patch.auto ?? cfg.auto,
          // Only send a token when the owner typed one — blank keeps the stored one.
          ...(form.botToken.trim() ? { botToken: form.botToken.trim() } : {}),
          ...(patch.groupTitle !== undefined ? { groupTitle: patch.groupTitle } : {}),
          ...(patch.defaultChatId !== undefined ? { defaultChatId: patch.defaultChatId } : {}),
        }),
      });
      setCfg(next);
      setForm({ botToken: "" });
      notify("Telegram settings saved");
      void load();
    } catch (e: any) {
      notify(e.message ?? "Save failed");
    } finally {
      setBusy(false);
    }
  };

  const act = async (label: string, fn: () => Promise<any>) => {
    setBusy(true);
    try {
      const r = await fn();
      const detail = r?.detail ?? r?.error ?? (r?.ok === false ? "Failed" : "Done");
      notify(`${label}: ${detail}`);
      void load();
    } catch (e: any) {
      notify(`${label}: ${e.message ?? "failed"}`);
    } finally {
      setBusy(false);
    }
  };

  const toggleAuto = (key: string, value: boolean) => {
    const auto = { ...cfg.auto, [key]: value };
    setCfg({ ...cfg, auto });
    void apiFetch("/control/telegram/config", { method: "PATCH", body: JSON.stringify({ auto }) })
      .then(() => load())
      .catch(() => notify("Could not save"));
  };

  const sendBroadcast = async () => {
    if (!broadcast.trim()) return notify("Write a message first");
    setBusy(true);
    try {
      const r = await apiFetch<any>("/control/telegram/group/send", {
        method: "POST",
        body: JSON.stringify({
          text: broadcast.trim(),
          mentionAll,
          mentionLinkIds: mentionIds,
        }),
      });
      notify(r?.ok ? `Broadcast: ${r.detail}` : `Broadcast failed: ${r?.detail ?? "unknown"}`);
      if (r?.ok) {
        setBroadcast("");
        setMentionIds([]);
        setMentionAll(false);
        void load();
      }
    } catch (e: any) {
      notify(`Broadcast: ${e.message ?? "failed"}`);
    } finally {
      setBusy(false);
    }
  };

  const sendDm = async () => {
    const target = staff.find((l) => l.id === dmLinkId);
    if (!target) return notify("Pick a person first");
    if (!dmText.trim()) return notify("Write a message first");
    setBusy(true);
    try {
      const r = await apiFetch<any>("/control/telegram/dm/send", {
        method: "POST",
        body: JSON.stringify({
          text: dmText.trim(),
          ...(target.userId ? { userId: target.userId } : { employeeId: target.employeeId }),
        }),
      });
      notify(r?.ok ? `Direct message: ${r.detail}` : `Direct message failed: ${r?.detail ?? "unknown"}`);
      if (r?.ok) {
        setDmText("");
        void load();
      }
    } catch (e: any) {
      notify(`Direct message: ${e.message ?? "failed"}`);
    } finally {
      setBusy(false);
    }
  };

  const toggleMention = (id: string) =>
    setMentionIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  /** One-tap onboarding link for an employee who has not linked yet. */
  const generateReachLink = async (employeeId: string) => {
    setBusy(true);
    try {
      const r = await apiFetch<any>("/control/telegram/link-code", { method: "POST", body: JSON.stringify({ employeeId }) });
      if (!r?.deepLink) {
        notify("Save a valid bot token first — Telegram needs a verified bot username.");
        return;
      }
      setReachLinks((prev) => ({ ...prev, [employeeId]: { deepLink: r.deepLink, code: r.code, ttlMinutes: r.ttlMinutes } }));
    } catch (e: any) {
      notify(e.message ?? "Could not create the link");
    } finally {
      setBusy(false);
    }
  };

  const copyText = async (text: string) => {
    await navigator.clipboard.writeText(text).catch(() => null);
    notify("Link copied — send it to them on WhatsApp/Telegram");
  };

  /** One-tap link for the signed-in admin, so group setup does not require an employee profile. */
  const linkSelf = async () => {
    setBusy(true);
    try {
      const r = await apiFetch<any>("/control/telegram/link-code", { method: "POST", body: JSON.stringify({ userId: user?.id }) });
      if (!r?.deepLink) {
        notify("Save a valid bot token first — Telegram needs a verified bot username.");
        return;
      }
      window.open(r.deepLink, "_blank", "noopener");
      notify(`Open the link and press Start. Code ${r.code} expires in ${r.ttlMinutes} minutes.`);
    } catch (e: any) {
      notify(e.message ?? "Could not create the link");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <CardShell>
        <SectionTitle title="Set up Telegram in 4 steps" subtitle="One bot serves staff notifications, the company group and direct messages" icon={<Bot className="size-4" />} />
        <ol className="flex flex-col gap-2 text-body leading-relaxed text-muted-foreground">
          <li>
            <b className="text-foreground">1.</b> In Telegram open <b>@BotFather</b> → send <span className="font-mono">/newbot</span> → choose a name and a username
            (it must end in <span className="font-mono">bot</span>). Copy the token it replies with.
          </li>
          <li>
            <b className="text-foreground">2.</b> In <b>Bot credentials</b> set <b>Mode = Live</b>, paste that token and press <b>Save &amp; verify</b> — the bot name fills in automatically after Telegram verifies it. Then switch the <b>Enabled</b> toggle on (top-right of that card).
          </li>
          <li>
            <b className="text-foreground">3.</b> Create a Telegram group and add the bot — the group connects automatically the moment the bot joins (use <b>Link my Telegram</b> below first if this account is not linked). Fallback: send{" "}
            <span className="font-mono">/start@{cfg.botUsername || "YourBot"}</span> or <span className="font-mono">/id@{cfg.botUsername || "YourBot"}</span> in the group.
          </li>
          <li>
            <b className="text-foreground">4.</b> Link each teammate once: <b>People → open the person → Telegram → Connect</b>, then send them the one-tap link. After that use broadcast / mention / direct message below.
          </li>
        </ol>
      </CardShell>

      <CardShell>
        <SectionTitle
          title="Bot credentials"
          subtitle="Encrypted at rest — the token is never returned to the browser"
          icon={<Bot className="size-4" />}
          action={
            <span className="flex items-center gap-1.5">
              <span className={cn("rounded-full px-2 py-0.5 text-micro font-bold", cfg.enabled ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-300" : "bg-muted text-muted-foreground")}>
                {cfg.enabled ? "enabled" : "disabled"}
              </span>
              <Switch checked={cfg.enabled} onChange={(v) => void save({ enabled: v })} />
            </span>
          }
        />

        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Mode" hint="Mock logs every send instead of calling Telegram">
            <Select value={cfg.mode} onChange={(e) => void save({ mode: e.target.value as "mock" | "live" })}>
              <option value="mock">Mock — log only</option>
              <option value="live">Live — deliver via Bot API</option>
            </Select>
          </Field>
          <Field
            label={`Bot token ${cfg.botTokenSet ? "(saved — leave blank to keep)" : ""}`}
            hint="From @BotFather: 123456789:AAH… — Telegram is asked to verify it before it is saved"
          >
            <Input
              type="password"
              value={form.botToken}
              onChange={(e) => setForm({ botToken: e.target.value })}
              placeholder={cfg.botTokenSet ? "••••••••" : "123456789:AAH…"}
              autoComplete="off"
            />
          </Field>
          <div className="flex flex-wrap items-end gap-2">
            <Btn variant="primary" onClick={() => void save()} disabled={busy}><Zap className="size-3.5" /> Save &amp; verify</Btn>
            <Btn variant="outline" onClick={() => act("Connection", () => apiFetch("/control/telegram/test-connection", { method: "POST" }))} disabled={busy}>Test connection</Btn>
            <Btn variant="outline" onClick={() => act("Test send", () => apiFetch("/control/telegram/test-send", { method: "POST", body: JSON.stringify({}) }))} disabled={busy}>
              <Send className="size-3.5" /> Test send
            </Btn>
          </div>
          <div className="flex flex-col gap-1 text-meta">
            <p>
              Bot: <b>{cfg.botUsername ? `@${cfg.botUsername}` : "not verified yet"}</b>
            </p>
            {cfg.botTokenSet && !cfg.botTokenValidFormat && (
              <p className="font-semibold text-rose-500">The saved token is not a BotFather token. Paste the full token again.</p>
            )}
            {cfg.botTokenSet && cfg.botTokenValidFormat && !cfg.enabled && (
              <p className="font-semibold text-amber-600 dark:text-amber-300">Token saved, but delivery is off — turn the Enabled switch on so the bot receives updates and can send.</p>
            )}
            <p className="text-muted-foreground">
              API: <span className="font-mono">{cfg.apiBase}</span>
            </p>
          </div>
        </div>
      </CardShell>

      <CardShell>
        <SectionTitle
          title="Company group"
          subtitle={group?.connected ? `Connected${group.title ? ` — ${group.title}` : ""}` : "Add the bot to a group and send /start inside it"}
          icon={<Link2 className="size-4" />}
          action={
            <span className="flex items-center gap-1.5 text-meta text-muted-foreground">
              Mentions <Switch checked={!!cfg.groupMentions} onChange={(v) => toggleAuto("groupMentions", v)} />
            </span>
          }
        />
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Group chat id" hint="Normally auto-detected from /start inside the group">
            <Input value={groupChatId} onChange={(e) => setGroupChatId(e.target.value)} placeholder="-1001234567890" className="!w-64" />
          </Field>
          <Btn
            variant="primary"
            disabled={busy}
            onClick={() =>
              act("Company group", () =>
                apiFetch("/control/telegram/group", { method: "POST", body: JSON.stringify({ chatId: groupChatId, mentions: cfg.groupMentions }) })
              )
            }
          >
            Connect group
          </Btn>
          <Btn variant="outline" disabled={busy} onClick={() => act("Group test", () => apiFetch("/control/telegram/test-send", { method: "POST", body: JSON.stringify({ chatId: groupChatId }) }))}>
            <Send className="size-3.5" /> Test in group
          </Btn>
          <Btn variant="ghost" disabled={busy} onClick={() => void linkSelf()}>
            <Link2 className="size-3.5" /> Link my Telegram
          </Btn>
          {group?.connected && (
            <Btn variant="ghost" disabled={busy} onClick={() => act("Group disconnected", () => apiFetch("/control/telegram/group", { method: "DELETE" }))}>
              <Trash2 className="size-3.5" /> Disconnect
            </Btn>
          )}
        </div>
        {group?.connected ? (
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl bg-muted/30 px-3 py-2 text-meta">
            <span className="size-1.5 rounded-full bg-emerald-500" />
            <span className="font-semibold">{group.title || "Company group"}</span>
            <span className="font-mono text-muted-foreground">{group.chatId}</span>
            {group.info?.error ? <span className="text-rose-500">{group.info.error}</span> : <span className="text-muted-foreground">{group.info?.type ?? ""}</span>}
          </div>
        ) : (
          <p className="mt-2 text-meta text-muted-foreground">
            The bot cannot see a group until it is a member. Add it, then send <span className="font-mono">/start@{cfg.botUsername || "YourBot"}</span> in the group from your linked account — the chat id is
            saved automatically. Type <span className="font-mono">/id@{cfg.botUsername || "YourBot"}</span> in any chat to see its id. BotFather privacy mode only delivers commands addressed to the bot.
          </p>
        )}
      </CardShell>

      <CardShell>
        <SectionTitle title="Broadcast to the group" subtitle="Announcements, reminders, anything — with real @mentions" icon={<Send className="size-4" />} />
        <Textarea
          value={broadcast}
          onChange={(e) => setBroadcast(e.target.value)}
          placeholder="Team, standup at 10:00. Please post your blockers before then."
          className="min-h-24"
        />
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-meta font-semibold text-muted-foreground">Mention:</span>
          {staff.length === 0 ? (
            <span className="text-meta text-muted-foreground">Link staff first</span>
          ) : (
            <>
              <Chip active={mentionAll} onClick={() => setMentionAll((v) => !v)}>Everyone</Chip>
              {staff.map((l) => (
                <Chip key={l.id} active={mentionIds.includes(l.id)} onClick={() => toggleMention(l.id)}>
                  {staffName(l)}
                </Chip>
              ))}
            </>
          )}
        </div>
        <div className="mt-3 flex items-center justify-between gap-2">
          <p className="text-micro text-muted-foreground">{cfg.defaultChatId ? `Sends to chat ${cfg.defaultChatId}` : "Connect a group first"}</p>
          <Btn variant="primary" onClick={() => void sendBroadcast()} disabled={busy || !cfg.defaultChatId}>
            <Send className="size-3.5" /> Send broadcast
          </Btn>
        </div>
      </CardShell>

      <CardShell>
        <SectionTitle title="Direct message a person" subtitle="Private Telegram DM from the Control panel" icon={<Send className="size-4" />} />
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="Person">
            <Select value={dmLinkId} onChange={(e) => setDmLinkId(e.target.value)}>
              <option value="">Pick a linked person…</option>
              {staff.map((l) => (
                <option key={l.id} value={l.id}>
                  {staffName(l)}{l.username ? ` (@${l.username})` : ""}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Message">
            <Input value={dmText} onChange={(e) => setDmText(e.target.value)} placeholder="Hey, can you send the revised deck by 4pm?" />
          </Field>
        </div>
        <div className="mt-3 flex justify-end">
          <Btn variant="outline" onClick={() => void sendDm()} disabled={busy || !dmLinkId}>
            <Send className="size-3.5" /> Send DM
          </Btn>
        </div>
      </CardShell>

      <CardShell>
        <SectionTitle
          title={`Team reach (${reach.filter((r) => r.linked).length}/${reach.length})`}
          subtitle="Who will actually receive a task or meeting DM. Linked people get every event below automatically."
          icon={<Link2 className="size-4" />}
          action={<Btn variant="ghost" onClick={() => void load()}>Refresh</Btn>}
        />
        {reach.length === 0 ? (
          <EmptyState title="No employees yet" hint="Add people in the People module first." />
        ) : (
          <div className="flex max-h-96 flex-col gap-1 overflow-y-auto">
            {reach.map((r) => {
              const invite = reachLinks[r.employeeId];
              return (
                <div key={r.employeeId} className="flex flex-wrap items-center gap-2 rounded-xl border border-border/60 px-3 py-2">
                  <span className={cn("size-1.5 rounded-full", r.linked ? "bg-emerald-500" : r.hasLogin ? "bg-amber-500" : "bg-muted-foreground/40")} />
                  <span className="text-body font-semibold">{r.name}</span>
                  <span className="text-micro text-muted-foreground">{r.roleTitle ?? r.department ?? ""}</span>
                  <span className="ml-auto flex items-center gap-2">
                    {r.linked ? (
                      <span className="text-micro font-semibold text-emerald-600 dark:text-emerald-300">
                        linked{r.username ? ` · @${r.username}` : ""}
                      </span>
                    ) : !r.hasLogin ? (
                      <span className="text-micro text-muted-foreground">no login — add one in Control → Users</span>
                    ) : invite ? (
                      <span className="flex items-center gap-1.5">
                        <code className="max-w-48 truncate rounded-lg bg-muted/50 px-2 py-1 font-mono text-micro">{invite.deepLink}</code>
                        <Btn variant="outline" className="!px-2 !py-1 text-meta" onClick={() => void copyText(invite.deepLink!)}>Copy</Btn>
                        <a href={invite.deepLink!} target="_blank" rel="noreferrer" className="rounded-lg bg-brand-gradient px-2 py-1 text-meta font-semibold text-white">Open</a>
                      </span>
                    ) : (
                      <Btn variant="outline" className="!py-1 text-meta" disabled={busy} onClick={() => void generateReachLink(r.employeeId)}>
                        Get link
                      </Btn>
                    )}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </CardShell>

      <CardShell>
        <SectionTitle title="Transport" subtitle="Long polling works locally; webhook is for a public HTTPS deploy" icon={<RefreshCw className="size-4" />} />
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border/60 bg-muted/20 px-3 py-2.5">
          <span className="text-meta font-bold">Transport</span>
          <span className="text-meta text-muted-foreground">
            {cfg.useWebhook ? "Webhook (production)" : "Long polling (dev / no public URL)"}
            {cfg.polling ? ` · ${cfg.polling.running ? "running" : "stopped"}` : ""}
          </span>
          <Input value={publicUrl} onChange={(e) => setPublicUrl(e.target.value)} placeholder="https://your-domain.com" className="!w-72 !py-1.5 text-meta" />
          <Btn variant="outline" className="!py-1.5" disabled={busy} onClick={() => act("Webhook", () => apiFetch("/control/telegram/webhook", { method: "POST", body: JSON.stringify({ publicUrl }) }))}>Register webhook</Btn>
          <Btn variant="ghost" className="!py-1.5" disabled={busy} onClick={() => act("Webhook removed", () => apiFetch("/control/telegram/webhook", { method: "DELETE" }))}>Remove</Btn>
          <Btn variant="ghost" className="!py-1.5" disabled={busy} onClick={() => act("Polling", () => apiFetch("/control/telegram/polling/sync", { method: "POST" }))}>
            <RefreshCw className="size-3.5" /> Sync polling
          </Btn>
          <Btn variant="ghost" className="!py-1.5" onClick={() => act("Webhook info", async () => { const r = await apiFetch("/control/telegram/webhook-info"); setInfo(r); return { detail: "loaded below" }; })}>Info</Btn>
        </div>
        {info && <pre className="mt-2 max-h-40 overflow-auto rounded-xl bg-muted/40 p-3 text-micro">{JSON.stringify(info, null, 2)}</pre>}
        <p className="mt-2 text-meta text-muted-foreground">
          Telegram cannot call <span className="font-mono">localhost</span>. On a laptop keep polling on; register the webhook only when the API is reachable on public HTTPS (443/80/88/8443).
        </p>
      </CardShell>

      <CardShell>
        <SectionTitle title="Automation" subtitle="Which events go out automatically. Every send is deduped and logged." />
        <div className="grid gap-2 md:grid-cols-2">
          {AUTO_LABELS.map(([key, label]) => (
            <div key={key} className="flex items-center justify-between gap-3 rounded-xl border border-border/60 px-3 py-2.5">
              <span className="text-body font-medium">{label}</span>
              <Switch checked={!!cfg.auto[key]} onChange={(v) => toggleAuto(key, v)} />
            </div>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <Btn variant="outline" onClick={() => act("Agenda", () => apiFetch("/people/automation/digest", { method: "POST" }))} disabled={busy}>Run digest now</Btn>
          <Btn variant="outline" onClick={() => act("Nudge", () => apiFetch("/people/automation/nudge-in", { method: "POST" }))} disabled={busy}>Run check-in nudge</Btn>
          <Btn variant="outline" onClick={() => act("Recompute", () => apiFetch("/people/automation/recompute", { method: "POST" }))} disabled={busy}>Recompute attendance</Btn>
        </div>
      </CardShell>

      <CardShell>
        <SectionTitle title={`Linked chats (${cfg.linkedChats})`} subtitle="People who pressed /start with a valid code" icon={<Link2 className="size-4" />} />
        {links.length === 0 ? (
          <EmptyState title="Nobody linked yet" hint="Open an employee profile → Telegram → Connect, then send them the one-tap link." />
        ) : (
          <div className="flex flex-col gap-1.5">
            {links.map((l) => (
              <div key={l.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-border/60 px-3 py-2">
                <span className={cn("size-1.5 rounded-full", l.isActive ? "bg-emerald-500" : "bg-muted-foreground/40")} />
                <span className="text-body font-semibold">{staffName(l)}</span>
                <span className="font-mono text-micro text-muted-foreground">{l.username ? `@${l.username}` : l.chatId}</span>
                <span className="ml-auto flex items-center gap-1.5">
                  <Btn variant="ghost" className="!px-2 !py-1 text-meta" onClick={() => act("Removed", () => apiFetch(`/control/telegram/links/${l.id}`, { method: "DELETE" }))}>
                    <Trash2 className="size-3.5" />
                  </Btn>
                </span>
              </div>
            ))}
          </div>
        )}
      </CardShell>

      <CardShell>
        <SectionTitle title="Message log" subtitle="Every send, its status and the failure reason" action={<Btn variant="ghost" onClick={() => void load()}>Refresh</Btn>} />
        {logs.length === 0 ? (
          <p className="text-body text-muted-foreground">Nothing sent yet.</p>
        ) : (
          <div className="flex max-h-80 flex-col gap-1 overflow-y-auto">
            {logs.map((l) => (
              <div key={l.id} className="flex flex-wrap items-center gap-2 rounded-lg bg-muted/40 px-3 py-1.5">
                <span className={cn("rounded-full px-2 py-0.5 text-micro font-bold", l.status === "sent" ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-300" : l.status === "mock" ? "bg-sky-500/10 text-sky-600 dark:text-sky-300" : l.status === "failed" ? "bg-rose-500/10 text-rose-600 dark:text-rose-300" : "bg-muted text-muted-foreground")}>{l.status}</span>
                <span className="text-meta font-semibold">{l.kind}</span>
                <span className="truncate text-meta text-muted-foreground">{l.title ?? l.body?.slice(0, 60)}</span>
                {l.error && <span className="text-micro text-rose-500">{l.error}</span>}
                <span className="ml-auto text-micro tabular-nums text-muted-foreground">{new Date(l.createdAt).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
              </div>
            ))}
          </div>
        )}
      </CardShell>
    </div>
  );
}
