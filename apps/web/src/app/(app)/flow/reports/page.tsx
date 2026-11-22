"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  CalendarClock,
  Clapperboard,
  Download,
  Film,
  ListChecks,
  Radio,
  RefreshCw,
  Rocket,
} from "lucide-react";
import { useApi } from "@/lib/use-api";
import { formatDate } from "@/lib/format";
import { Btn } from "@/components/table";
import { Field, Input, Select } from "@/components/ui";
import { EmptyState, PageHeader, cn } from "@/components/shared";
import { CHANNELS, CHANNEL_LABEL, KIND_LABEL } from "@/components/flow/deliverable-meta";
import type { ProductionItem, ProductionReport } from "@/lib/types";

const dayKey = (d: Date) => d.toISOString().slice(0, 10);
const shiftDays = (days: number) => dayKey(new Date(Date.now() + days * 86400000));

const GROUP_OPTIONS = [
  { value: "DATE", label: "By date" },
  { value: "CAMPAIGN", label: "By campaign" },
  { value: "WORK_TYPE", label: "By work type" },
  { value: "CHANNEL", label: "By channel" },
  { value: "PROJECT", label: "By project" },
  { value: "CLIENT", label: "By client" },
  { value: "KIND", label: "By family" },
];

const STATUS_LABEL: Record<string, string> = {
  PENDING: "Pending",
  IN_PROGRESS: "In progress",
  DELIVERED: "Delivered",
};

const STATUS_STYLE: Record<string, string> = {
  DELIVERED: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
  IN_PROGRESS: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
  PENDING: "bg-muted text-muted-foreground",
};

const weekday = (key: string) => {
  const d = new Date(`${key}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime())) return key;
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
};

function csvDownload(filename: string, rows: (string | number)[][]) {
  const csv = rows
    .map((r) => r.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(","))
    .join("\r\n");
  const url = URL.createObjectURL(new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

const shootDaysLabel = (item: ProductionItem) => {
  const planned = item.plannedShootDays ?? 0;
  if (!planned && !item.shootDays) return null;
  return `${planned} planned · ${item.shootDays} booked`;
};

/**
 * Cross-project production report: what ships on which day, for which campaign,
 * and how much shooting it needed. The per-project report is the frozen client
 * document; this page is the owner's planning view.
 */
export default function ProductionReportPage() {
  const [from, setFrom] = useState(shiftDays(-7));
  const [to, setTo] = useState(shiftDays(60));
  const [clientId, setClientId] = useState("");
  const [projectId, setProjectId] = useState("");
  const [campaignId, setCampaignId] = useState("");
  const [workTypeId, setWorkTypeId] = useState("");
  const [channel, setChannel] = useState("");
  const [groupBy, setGroupBy] = useState("DATE");

  const { data: clients } = useApi<any[]>("/accounts/client-lookup");
  const { data: projects } = useApi<any[]>("/flow/project-lookup");
  const { data: campaignData } = useApi<any[]>(
    clientId ? `/calendar/campaigns?clientId=${clientId}` : "/calendar/campaigns"
  );
  const { data: types } = useApi<any[]>("/flow/deliverable-types");

  const qs = useMemo(() => {
    const p = new URLSearchParams({ from, to, groupBy });
    if (clientId) p.set("clientId", clientId);
    if (projectId) p.set("projectId", projectId);
    if (campaignId) p.set("campaignId", campaignId);
    if (workTypeId) p.set("workTypeId", workTypeId);
    if (channel) p.set("channel", channel);
    return p.toString();
  }, [from, to, groupBy, clientId, projectId, campaignId, workTypeId, channel]);

  const { data, error, loading, mutate } = useApi<ProductionReport>(
    `/flow/production-report?${qs}`
  );

  const campaigns = (campaignData ?? []).filter(
    (c) => !clientId || c.clientId === clientId
  );
  const projectOptions = (projects ?? []).filter(
    (p: any) => !clientId || p.clientId === clientId
  );

  const reset = () => {
    setClientId("");
    setProjectId("");
    setCampaignId("");
    setWorkTypeId("");
    setChannel("");
    setGroupBy("DATE");
    setFrom(shiftDays(-7));
    setTo(shiftDays(60));
  };

  const exportCsv = () => {
    if (!data) return;
    csvDownload(`production-${data.range.from}-to-${data.range.to}.csv`, [
      ["Date (goes live)", "Title", "Work type", "Family", "Channel", "Project", "Client", "Campaign", "Status", "Due", "Shoot days planned", "Shoot days booked"],
      ...data.items.map((i) => [
        i.publishAt ?? "",
        i.topic || i.title,
        i.workTypeName ?? "",
        KIND_LABEL[i.kind ?? "OTHER"] ?? "",
        i.channel ? CHANNEL_LABEL[i.channel] ?? i.channel : "",
        i.projectName,
        i.clientName,
        i.campaignName ?? "",
        STATUS_LABEL[i.status] ?? i.status,
        i.dueDate ?? "",
        i.plannedShootDays ?? 0,
        i.shootDays,
      ]),
    ]);
  };

  const totals = data?.totals;

  return (
    <div className="flex flex-col gap-3">
      <PageHeader
        title="Production report"
        subtitle="What we make on which day, for which campaign, and how much shooting it takes."
        actions={
          <>
            <Link href="/flow">
              <Btn variant="ghost">
                <ArrowLeft className="size-3.5" /> Flow
              </Btn>
            </Link>
            <Btn variant="ghost" onClick={() => mutate()}>
              <RefreshCw className={cn("size-3.5", loading && "animate-spin")} /> Refresh
            </Btn>
            <Btn variant="primary" onClick={exportCsv}>
              <Download className="size-3.5" /> CSV
            </Btn>
          </>
        }
      />

      {/* ── filters ── */}
      <div className="rounded-2xl border border-border bg-card p-3">
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
          <Field label="From">
            <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </Field>
          <Field label="To">
            <Input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
          </Field>
          <Field label="Client">
            <Select
              value={clientId}
              onChange={(e) => {
                setClientId(e.target.value);
                setProjectId("");
                setCampaignId("");
              }}
            >
              <option value="">All clients</option>
              {(clients ?? []).map((c: any) => (
                <option key={c.id} value={c.id}>
                  {c.companyName}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Project">
            <Select
              value={projectId}
              onChange={(e) => {
                const p = projectOptions.find((x: any) => x.id === e.target.value);
                setProjectId(e.target.value);
                if (p?.clientId) setClientId(p.clientId);
              }}
            >
              <option value="">All projects</option>
              {projectOptions.map((p: any) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Campaign">
            <Select value={campaignId} onChange={(e) => setCampaignId(e.target.value)}>
              <option value="">All campaigns</option>
              {campaigns.map((c: any) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Work type">
            <Select value={workTypeId} onChange={(e) => setWorkTypeId(e.target.value)}>
              <option value="">All work types</option>
              {(types ?? []).map((t: any) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Group by">
            <Select value={groupBy} onChange={(e) => setGroupBy(e.target.value)}>
              {GROUP_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {CHANNELS.map((c) => (
            <button
              key={c.value}
              type="button"
              onClick={() => setChannel(channel === c.value ? "" : c.value)}
              className={cn(
                "rounded-full border px-2.5 py-1 text-micro font-bold transition-colors",
                channel === c.value
                  ? "border-primary/40 bg-primary/10 text-primary"
                  : "border-border text-muted-foreground hover:text-foreground"
              )}
            >
              {c.label}
            </button>
          ))}
          <button
            type="button"
            onClick={reset}
            className="ml-auto rounded-lg px-2 py-1 text-micro font-bold text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            Reset
          </button>
        </div>
      </div>

      {error && (
        <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-body text-rose-600 dark:text-rose-300">
          {error}
        </p>
      )}

      {/* ── totals ── */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {[
          { label: "Deliverables", value: totals?.items ?? 0, sub: "in range", icon: ListChecks, tone: "default" },
          { label: "Delivered", value: totals?.delivered ?? 0, sub: `${totals?.pending ?? 0} pending`, icon: Rocket, tone: "emerald" },
          { label: "Campaigns", value: totals?.campaigns ?? 0, sub: "carrying work", icon: Radio, tone: "violet" },
          { label: "Shoot days", value: totals?.actualShootDays ?? 0, sub: `${totals?.plannedShootDays ?? 0} planned`, icon: Clapperboard, tone: "amber" },
          { label: "Shoots", value: totals?.shoots ?? 0, sub: "call sheets", icon: Film, tone: "sky" },
          { label: "Window", value: `${data?.range.from?.slice(5) ?? "—"}`, sub: `to ${data?.range.to?.slice(5) ?? "—"}`, icon: CalendarClock, tone: "default" },
        ].map((s) => (
          <div key={s.label} className="rounded-xl border border-border bg-card px-3 py-2">
            <div className="flex items-center gap-1.5 text-micro font-bold uppercase tracking-wide text-muted-foreground">
              <s.icon className="size-3" /> {s.label}
            </div>
            <p className="mt-0.5 font-heading text-title font-bold leading-none tabular-nums">{s.value}</p>
            <p className="mt-0.5 text-micro text-muted-foreground">{s.sub}</p>
          </div>
        ))}
      </div>

      {loading && !data ? (
        <p className="text-meta text-muted-foreground">Building the report…</p>
      ) : !data || data.totals.items === 0 ? (
        <EmptyState
          title="Nothing in this window"
          hint="Widen the dates, or add deliverables with a due date / go-live date."
        />
      ) : (
        <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_340px]">
          <div className="flex flex-col gap-3">
            {/* ── day sheet ── */}
            <div className="rounded-2xl border border-border bg-card p-3">
              <div className="mb-2 flex items-center justify-between">
                <h2 className="font-heading text-body font-bold">Production sheet</h2>
                <span className="text-micro text-muted-foreground">
                  {data.sheet.length} day{data.sheet.length === 1 ? "" : "s"}
                </span>
              </div>
              <div className="flex flex-col gap-1.5">
                {data.sheet.map((day) => (
                  <div key={day.date} className="rounded-xl border border-border/60 px-2.5 py-2">
                    <p className="text-meta font-bold">
                      {weekday(day.date)}
                      {day.shoots.length > 0 && (
                        <span className="ml-2 rounded-full bg-violet-500/10 px-1.5 py-0.5 text-micro font-bold text-violet-500">
                          shoot day
                        </span>
                      )}
                    </p>
                    <div className="mt-1 flex flex-col gap-1">
                      {day.shoots.map((s) => (
                        <p key={`s-${s.id}`} className="flex items-start gap-1.5 text-meta">
                          <Clapperboard className="mt-0.5 size-3 shrink-0 text-violet-500" />
                          <span className="min-w-0">
                            <span className="font-semibold">{s.title}</span>
                            <span className="text-muted-foreground"> · {s.projectName}</span>
                            {s.location && <span className="text-muted-foreground"> · {s.location}</span>}
                          </span>
                        </p>
                      ))}
                      {day.publish.map((p) => (
                        <p key={`p-${p.id}`} className="flex items-start gap-1.5 text-meta">
                          <Radio className="mt-0.5 size-3 shrink-0 text-sky-500" />
                          <span className="min-w-0">
                            <span className="font-semibold">{p.title}</span>
                            <span className="text-muted-foreground"> · goes live · {p.projectName}</span>
                            {p.campaignName && (
                              <span className="text-muted-foreground"> · {p.campaignName}</span>
                            )}
                          </span>
                        </p>
                      ))}
                      {day.due.map((d) => (
                        <p key={`d-${d.id}`} className="flex items-start gap-1.5 text-meta text-muted-foreground">
                          <ListChecks className="mt-0.5 size-3 shrink-0" />
                          <span className="min-w-0">
                            <span className="font-medium text-foreground/80">{d.title}</span> · due ·{" "}
                            {d.projectName}
                          </span>
                        </p>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* ── groups ── */}
            <div className="rounded-2xl border border-border bg-card p-3">
              <h2 className="mb-2 font-heading text-body font-bold">
                {GROUP_OPTIONS.find((g) => g.value === data.groupBy)?.label ?? "Breakdown"}
              </h2>
              <div className="flex flex-col gap-2">
                {data.groups.map((group) => (
                  <div key={group.key} className="rounded-xl border border-border/60 p-2.5">
                    <div className="flex items-baseline justify-between gap-2">
                      <p className="text-meta font-bold">{group.label}</p>
                      <p className="text-micro tabular-nums text-muted-foreground">
                        {group.delivered}/{group.items.length} delivered
                      </p>
                    </div>
                    <ul className="mt-1 flex flex-col gap-0.5">
                      {group.items.map((item) => (
                        <li key={item.id} className="flex flex-wrap items-baseline gap-x-2 text-meta">
                          <span className="font-medium">{item.topic || item.title}</span>
                          {item.workTypeName && (
                            <span className="text-micro text-muted-foreground">{item.workTypeName}</span>
                          )}
                          <span
                            className={cn(
                              "rounded-full px-1.5 text-micro font-bold",
                              STATUS_STYLE[item.status]
                            )}
                          >
                            {STATUS_LABEL[item.status]}
                          </span>
                          <Link
                            href={`/flow/${item.projectId}?tab=deliverables`}
                            className="text-micro text-muted-foreground hover:text-primary hover:underline"
                          >
                            {item.projectName}
                          </Link>
                          {shootDaysLabel(item) && (
                            <span className="text-micro text-violet-500">{shootDaysLabel(item)}</span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* ── side rollups ── */}
          <div className="flex flex-col gap-3">
            <div className="rounded-2xl border border-border bg-card p-3">
              <h2 className="mb-2 font-heading text-body font-bold">Work mix</h2>
              {!data.workTypes.length ? (
                <p className="text-meta text-muted-foreground">No work types tagged yet.</p>
              ) : (
                <div className="flex flex-col gap-1.5">
                  {data.workTypes.map((w) => {
                    const pct = w.total ? Math.round((w.delivered / w.total) * 100) : 0;
                    return (
                      <div key={w.workTypeId ?? w.name}>
                        <div className="flex items-baseline justify-between gap-2 text-meta">
                          <span className="min-w-0 truncate font-medium">{w.name}</span>
                          <span className="shrink-0 tabular-nums text-muted-foreground">
                            {w.delivered}/{w.total} {w.unit}
                          </span>
                        </div>
                        <div className="mt-0.5 h-1.5 overflow-hidden rounded-full bg-muted">
                          <div
                            className={cn(
                              "h-full rounded-full",
                              pct >= 100 ? "bg-emerald-500" : pct >= 40 ? "bg-amber-400" : "bg-primary"
                            )}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-border bg-card p-3">
              <h2 className="mb-2 font-heading text-body font-bold">Campaigns</h2>
              {!data.campaigns.length ? (
                <p className="text-meta text-muted-foreground">No campaigns in range.</p>
              ) : (
                <div className="flex flex-col gap-2">
                  {data.campaigns.map((c) => (
                    <div key={c.campaignId ?? "none"} className="rounded-xl border border-border/60 p-2">
                      <div className="flex items-baseline justify-between gap-2">
                        <p className="min-w-0 truncate text-meta font-bold">{c.name}</p>
                        <span className="shrink-0 text-micro tabular-nums text-muted-foreground">
                          {c.delivered}/{c.total}
                        </span>
                      </div>
                      <p className="text-micro text-muted-foreground">
                        {c.budget != null
                          ? `${c.currency} ${c.budget.toLocaleString()} budget`
                          : "No budget set"}
                        {c.publishDates.length
                          ? ` · ${formatDate(c.publishDates[0])}${c.publishDates.length > 1 ? ` → ${formatDate(c.publishDates[c.publishDates.length - 1])}` : ""}`
                          : ""}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
