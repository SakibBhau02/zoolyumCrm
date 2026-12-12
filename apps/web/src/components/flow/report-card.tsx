"use client";

import { useMemo, useState } from "react";
import {
  BarChart3,
  CalendarDays,
  Camera,
  CheckCircle2,
  Clock,
  Download,
  FileText,
  MapPin,
  Package,
  Rocket,
  Send,
  Sparkles,
  Trash2,
  Users,
} from "lucide-react";
import { apiFetch } from "@/lib/api";
import { formatBDT, formatDate, timeAgo } from "@/lib/format";
import { Btn } from "@/components/table";
import { Textarea } from "@/components/ui";
import { cn } from "@/components/shared";
import type {
  ProjectReport,
  ReportDeliverableItem,
  ReportGrouping,
} from "@/lib/types";
import { useBranding } from "@/lib/branding-context";
import {
  CHANNEL_LABEL,
  CHANNEL_STYLE,
  KIND_LABEL,
  KIND_STYLE,
} from "./deliverable-meta";

const STATUS_STYLE: Record<string, string> = {
  DRAFT: "border-border bg-muted text-muted-foreground",
  FINAL: "border-sky-500/30 bg-sky-500/10 text-sky-600 dark:text-sky-400",
  SENT: "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
};

const TASK_STATUS = [
  { key: "DONE", label: "done", color: "bg-emerald-500" },
  { key: "REVIEW", label: "in review", color: "bg-amber-400" },
  { key: "IN_PROGRESS", label: "in progress", color: "bg-sky-500" },
  { key: "BLOCKED", label: "blocked", color: "bg-rose-500" },
  { key: "TODO", label: "to start", color: "bg-muted-foreground/30" },
] as const;

const SHOOT_STATUS_STYLE: Record<string, string> = {
  PLANNED: "border-border text-muted-foreground",
  CONFIRMED: "border-sky-500/30 bg-sky-500/10 text-sky-600 dark:text-sky-400",
  IN_PROGRESS: "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400",
  WRAPPED: "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
  CANCELLED: "border-rose-500/30 bg-rose-500/10 text-rose-500",
};

/** Tinted tile per production family — the breakdown grid's colour language. */
const KIND_TILE: Record<string, string> = {
  GRAPHIC: "border-sky-500/25 bg-sky-500/[0.055] text-sky-700 dark:text-sky-300",
  VIDEO: "border-violet-500/25 bg-violet-500/[0.055] text-violet-700 dark:text-violet-300",
  PHOTO: "border-amber-500/25 bg-amber-500/[0.055] text-amber-700 dark:text-amber-300",
  COPY: "border-emerald-500/25 bg-emerald-500/[0.055] text-emerald-700 dark:text-emerald-300",
  OTHER: "border-border bg-muted/20 text-foreground",
};

const groupOf = (
  item: ReportDeliverableItem,
  groupBy: ReportGrouping | null | undefined
) => {
  if (groupBy === "KIND") return KIND_LABEL[item.kind ?? "OTHER"] ?? "Other";
  if (groupBy === "WORK_TYPE") return item.workTypeName ?? KIND_LABEL[item.kind ?? "OTHER"] ?? "Other";
  if (groupBy === "CHANNEL") return item.channel ? CHANNEL_LABEL[item.channel] ?? item.channel : "No channel";
  if (groupBy === "DATE") return item.publishAt ?? item.dueDate ?? "No date";
  if (groupBy === "OWNER") return item.ownerName ?? "Unassigned";
  if (groupBy === "NONE") return "All deliverables";
  return item.campaignName ?? "No campaign";
};

const groupItems = (
  items: ReportDeliverableItem[],
  groupBy: ReportGrouping | null | undefined
) => {
  // Campaigns key by ID (two same-name campaigns must not merge); other axes
  // key by label. Returns { label, items } so group headings can render —
  // the chosen groupBy used to be computed then flattened away.
  const map = new Map<string, { label: string; items: ReportDeliverableItem[] }>();
  for (const item of items) {
    const label = groupOf(item, groupBy);
    const key = !groupBy || groupBy === "CAMPAIGN" ? (item.campaignId ?? "__none") : label;
    const bucket = map.get(key) ?? { label, items: [] };
    bucket.items.push(item);
    map.set(key, bucket);
  }
  return [...map.values()];
};

const sliceGroups = (
  groups: { label: string; items: ReportDeliverableItem[] }[],
  cap: number
) => {
  let left = cap;
  const out: { label: string; items: ReportDeliverableItem[] }[] = [];
  for (const g of groups) {
    if (left <= 0) break;
    const items = g.items.slice(0, left);
    left -= items.length;
    out.push({ label: g.label, items });
  }
  return out;
};

const monthShort = (value: string) =>
  new Date(value).toLocaleDateString("en-GB", { month: "short" }).toUpperCase();
const dayNumber = (value: string) =>
  new Date(value).toLocaleDateString("en-GB", { day: "2-digit" });
const periodDays = (from: string, to: string) => {
  const a = new Date(from).getTime();
  const b = new Date(to).getTime();
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.max(1, Math.round((b - a) / 86400000) + 1);
};

/** Small inline progress bar used in the KPI tiles. */
function MiniBar({ pct, tone = "primary" }: { pct: number; tone?: "primary" | "emerald" | "amber" }) {
  const color =
    pct >= 100 ? "bg-emerald-500" : tone === "emerald" ? "bg-emerald-500" : tone === "amber" ? "bg-amber-400" : "bg-primary";
  return (
    <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted">
      <div className={cn("h-full rounded-full", color)} style={{ width: `${Math.min(100, Math.max(0, pct))}%` }} />
    </div>
  );
}

function Kpi({
  label,
  value,
  sub,
  icon: Icon,
  pct,
  tone = "primary",
}: {
  label: string;
  value: string;
  sub: string;
  icon: typeof BarChart3;
  pct?: number;
  tone?: "primary" | "emerald" | "amber";
}) {
  return (
    <div className="bg-card px-3.5 py-3">
      <div className="flex items-center gap-1.5 text-micro font-bold uppercase tracking-wide text-muted-foreground">
        <Icon className="size-3.5 text-primary/70" />
        {label}
      </div>
      <p className="mt-1 font-heading text-[1.35rem] font-bold tabular-nums leading-none">{value}</p>
      {pct !== undefined && <MiniBar pct={pct} tone={tone} />}
      <p className="mt-1 truncate text-micro text-muted-foreground">{sub}</p>
    </div>
  );
}

function Chips({ item }: { item: ReportDeliverableItem }) {
  const chips: { label: string; className?: string }[] = [];
  if (item.workTypeName) chips.push({ label: item.workTypeName });
  if (item.channel) chips.push({ label: CHANNEL_LABEL[item.channel] ?? item.channel, className: CHANNEL_STYLE[item.channel] });
  if (item.ownerName) chips.push({ label: item.ownerName });
  if (item.campaignName) chips.push({ label: item.campaignName });
  return (
    <div className="mt-1 flex flex-wrap gap-1">
      {chips.map((chip, i) => (
        <span
          key={`${chip.label}-${i}`}
          className={cn(
            "rounded-full border border-border/70 px-1.5 py-px text-micro font-semibold text-muted-foreground",
            chip.className
          )}
        >
          {chip.label}
        </span>
      ))}
    </div>
  );
}

function WorkItem({ item, delivered }: { item: ReportDeliverableItem; delivered: boolean }) {
  const shootDates = (item.shoots ?? []).map((s) => formatDate(s.date)).join(", ");
  return (
    <li className="rounded-xl border border-border/60 bg-card p-2.5">
      <div className="flex items-start gap-2">
        <span
          className={cn(
            "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full",
            delivered ? "bg-emerald-500/15 text-emerald-500" : "bg-muted text-muted-foreground"
          )}
        >
          {delivered ? <CheckCircle2 className="size-3.5" /> : <Clock className="size-3" />}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={cn("rounded-full border px-1.5 py-px text-micro font-bold", KIND_STYLE[item.kind ?? "OTHER"])}>
              {KIND_LABEL[item.kind ?? "OTHER"] ?? "Other"}
            </span>
            {item.completedAt && delivered && (
              <span className="text-micro font-semibold text-emerald-500">delivered {formatDate(item.completedAt)}</span>
            )}
            {!delivered && item.dueDate && (
              <span className="text-micro font-semibold text-muted-foreground">due {formatDate(item.dueDate)}</span>
            )}
          </div>
          <p className="mt-1 truncate text-body font-semibold leading-tight">{item.topic || item.title}</p>
          {delivered && item.objective && (
            <p className="mt-0.5 line-clamp-2 text-micro text-muted-foreground">{item.objective}</p>
          )}
          <Chips item={item} />
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-micro text-muted-foreground">
            {shootDates ? (
              <span className="inline-flex items-center gap-1 text-violet-500">
                <Camera className="size-3" /> shot {shootDates}
              </span>
            ) : item.plannedShootDays ? (
              <span className="inline-flex items-center gap-1 text-muted-foreground">
                <Camera className="size-3" /> {item.plannedShootDays} shoot day{item.plannedShootDays === 1 ? "" : "s"} planned
              </span>
            ) : null}
            {item.publishAt && (
              <span className="inline-flex items-center gap-1 text-sky-500">
                <Rocket className="size-3" /> live {formatDate(item.publishAt)}
              </span>
            )}
            {item.tasksTotal ? (
              <span className="inline-flex items-center gap-1">
                <CheckCircle2 className="size-3" /> {item.tasksDone ?? 0}/{item.tasksTotal} tasks
              </span>
            ) : null}
          </div>
        </div>
      </div>
    </li>
  );
}

export function ReportCard({
  report,
  currency,
  onChanged,
  notify,
  project,
  anchored,
}: {
  report: ProjectReport;
  currency: string;
  onChanged: () => void;
  notify: (message: string) => void;
  project: any;
  anchored: boolean;
}) {
  const [notesEdit, setNotesEdit] = useState(false);
  const [notesDraft, setNotesDraft] = useState(report.pmNotes ?? "");
  const [busy, setBusy] = useState(false);
  const [showAllWork, setShowAllWork] = useState(false);
  const [showAllShoots, setShowAllShoots] = useState(false);
  const { branding } = useBranding();

  const summary = report.summary;
  const groupBy = report.groupBy ?? "CAMPAIGN";
  const completed = report.completed ?? [];
  const pending = report.pending ?? [];
  const shoots = report.shoots ?? [];

  const deliveredGroups = useMemo(() => groupItems(completed, groupBy), [completed, groupBy]);
  const pendingGroups = useMemo(() => groupItems(pending, groupBy), [pending, groupBy]);

  const total = summary?.total ?? completed.length + pending.length;
  const deliveredAll = summary?.delivered ?? completed.length;
  const deliveredInPeriod = summary?.deliveredInPeriod ?? completed.length;
  const pendingCount = summary?.pending ?? pending.length;
  const inProgress = pending.filter((i) => i.status === "IN_PROGRESS").length;
  const notStarted = Math.max(0, pendingCount - inProgress);
  const deliveredPct = total ? Math.round((deliveredAll / total) * 100) : 0;
  const inProgressPct = total ? Math.round((inProgress / total) * 100) : 0;
  const tasks = summary?.tasks;
  const taskPct = tasks?.total ? Math.round((tasks.done / tasks.total) * 100) : 0;
  const periodLength = periodDays(report.periodStart, report.periodEnd);
  const visibleShoots = showAllShoots ? shoots : shoots.slice(0, 5);
  const deliveredVisibleGroups = showAllWork ? deliveredGroups : sliceGroups(deliveredGroups, 4);
  const pendingVisibleGroups = showAllWork ? pendingGroups : sliceGroups(pendingGroups, 4);

  const saveNotes = async () => {
    setBusy(true);
    try {
      await apiFetch(`/flow/reports/${report.id}`, {
        method: "PATCH",
        body: JSON.stringify({ pmNotes: notesDraft }),
      });
      setNotesEdit(false);
      notify("Report notes saved");
      onChanged();
    } catch (e: any) {
      notify(e?.message ?? "Could not save the notes");
    } finally {
      setBusy(false);
    }
  };

  const setStatus = async (status: string) => {
    try {
      await apiFetch(`/flow/reports/${report.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      notify(status === "SENT" ? "Report marked sent" : "Report updated");
      onChanged();
    } catch (e: any) {
      notify(e?.message ?? "Could not update the report");
    }
  };

  const remove = async () => {
    if (!window.confirm("Delete this report? The snapshot cannot be recovered.")) return;
    try {
      await apiFetch(`/flow/reports/${report.id}`, { method: "DELETE" });
      notify("Report deleted");
      onChanged();
    } catch (e: any) {
      notify(e?.message ?? "Could not delete the report");
    }
  };

  const downloadPdf = async () => {
    setBusy(true);
    try {
      // jsPDF is heavy — load it only when someone actually exports.
      const { buildProjectReportPdf } = await import("@/lib/project-report-pdf");
      const doc = await buildProjectReportPdf(
        report,
        {
          name: project?.name ?? "Project",
          clientName: project?.client?.companyName ?? null,
          currency,
          pmName: project?.assignedPm?.name ?? null,
          uid: project?.uid ?? null,
          status: project?.status ?? null,
          category: project?.category ?? null,
          startDate: project?.startDate ?? null,
          targetEndDate: project?.targetEndDate ?? null,
          value: project?.amount ?? project?.budgetAmount ?? null,
        },
        { branding: branding as any }
      );
      const safe = `${project?.name ?? "project"}-${report.title}`
        .replace(/[^\w\s-]+/g, "")
        .replace(/\s+/g, "-")
        .slice(0, 80);
      doc.save(`${safe}.pdf`);
      notify("PDF downloaded");
    } catch (e: any) {
      notify(e?.message ?? "Could not build the PDF");
    } finally {
      setBusy(false);
    }
  };

  return (
    <article
      id={`report-${report.id}`}
      className={cn(
        "overflow-hidden rounded-3xl border border-border/70 bg-card shadow-sm",
        anchored && "border-primary/60 ring-2 ring-primary/20"
      )}
    >
      <div className="h-1 bg-brand-gradient" />

      {/* ── header ─────────────────────────────────────────────────────────── */}
      <header className="relative overflow-hidden bg-gradient-to-br from-primary/[0.09] via-primary/[0.03] to-transparent px-4 pb-3.5 pt-4 sm:px-5">
        <div className="pointer-events-none absolute -right-10 -top-14 size-44 rounded-full bg-primary/10 blur-2xl" />
        <div className="relative flex flex-wrap items-start gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-micro font-bold uppercase tracking-[0.16em] text-primary">
                Progress report
              </span>
              <span className={cn("rounded-full border px-2 py-0.5 text-micro font-bold uppercase tracking-wide", STATUS_STYLE[report.status])}>
                {report.status.toLowerCase()}
              </span>
              {report.campaignLabel && (
                <span className="rounded-full border border-border/70 bg-card/70 px-2 py-0.5 text-micro font-semibold text-muted-foreground">
                  {report.campaignLabel}
                </span>
              )}
            </div>
            <h3 className="mt-1.5 truncate font-heading text-body-lg font-bold leading-tight sm:text-title-sm">
              {report.title}
            </h3>
            <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-micro text-muted-foreground">
              <span className="inline-flex items-center gap-1 font-semibold text-foreground/70">
                <CalendarDays className="size-3" />
                {formatDate(report.periodStart)} – {formatDate(report.periodEnd)}
              </span>
              {periodLength && <span>· {periodLength} days</span>}
              <span>· generated {timeAgo(report.createdAt)}</span>
              {report.generatedBy?.name && <span>by {report.generatedBy.name}</span>}
              {report.sentAt && <span className="text-emerald-500">· sent {timeAgo(report.sentAt)}</span>}
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <Btn variant="outline" onClick={downloadPdf} className={cn("!bg-card/80", busy && "opacity-60")}>
              <Download className="size-3.5" /> PDF
            </Btn>
            {report.status !== "SENT" && (
              <button
                type="button"
                onClick={() => setStatus("SENT")}
                className="inline-flex items-center gap-1 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-micro font-bold text-emerald-600 transition-colors hover:bg-emerald-500/20 dark:text-emerald-400"
                title="Mark sent to the client"
              >
                <Send className="size-3.5" /> Mark sent
              </button>
            )}
            <button
              type="button"
              onClick={remove}
              className="rounded-xl p-2 text-muted-foreground transition-colors hover:bg-rose-500/10 hover:text-rose-400"
              title="Delete report"
            >
              <Trash2 className="size-3.5" />
            </button>
          </div>
        </div>
      </header>

      {/* ── KPI tiles ──────────────────────────────────────────────────────── */}
      <div className="grid grid-cols-2 gap-px border-y border-border/60 bg-border/50 lg:grid-cols-4">
        <Kpi
          label="Delivered"
          value={`${deliveredAll}/${total}`}
          sub={`${deliveredInPeriod} delivered this period`}
          icon={CheckCircle2}
          pct={deliveredPct}
          tone="emerald"
        />
        <Kpi
          label="Still open"
          value={String(pendingCount)}
          sub={`${inProgress} in progress · ${notStarted} not started`}
          icon={Clock}
          pct={total ? Math.round((pendingCount / total) * 100) : 0}
          tone="amber"
        />
        <Kpi
          label="Tasks completed"
          value={tasks ? `${tasks.done}/${tasks.total}` : "—"}
          sub={tasks ? `${tasks.open} task${tasks.open === 1 ? "" : "s"} still open` : "No linked tasks"}
          icon={BarChart3}
          pct={taskPct}
          tone="emerald"
        />
        <Kpi
          label="Shoot days"
          value={String(summary?.shoots?.count ?? shoots.length)}
          sub={
            summary?.shoots
              ? `${summary.shoots.fullDays} full · ${summary.shoots.halfDays} half · ${summary.shoots.crewCount} crew`
              : "No production days"
          }
          icon={Camera}
        />
      </div>

      {/* ── delivery progress ──────────────────────────────────────────────── */}
      <div className="px-4 pt-3.5 sm:px-5">
        <div className="flex items-center justify-between gap-2">
          <p className="text-micro font-bold uppercase tracking-wide text-muted-foreground">Delivery progress</p>
          <span className="text-micro font-bold tabular-nums text-foreground">{deliveredPct}%</span>
        </div>
        <div className="mt-1.5 flex h-2.5 overflow-hidden rounded-full bg-muted">
          <div className="h-full bg-emerald-500" style={{ width: `${deliveredPct}%` }} />
          <div className="h-full bg-amber-400" style={{ width: `${inProgressPct}%` }} />
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-micro text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <span className="size-2 rounded-full bg-emerald-500" /> delivered {deliveredAll}
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="size-2 rounded-full bg-amber-400" /> in progress {inProgress}
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="size-2 rounded-full bg-muted-foreground/30" /> not started {notStarted}
          </span>
          <span className="ml-auto font-semibold text-foreground/70">{total} committed</span>
        </div>

        {tasks && tasks.total > 0 && (
          <div className="mt-3 rounded-xl border border-border/60 bg-muted/25 px-2.5 py-2">
            <div className="flex items-center justify-between gap-2">
              <p className="inline-flex items-center gap-1 text-micro font-bold uppercase tracking-wide text-muted-foreground">
                <CheckCircle2 className="size-3.5" /> Task health
              </p>
              <span className="text-micro font-bold tabular-nums">
                {tasks.done}/{tasks.total} done
              </span>
            </div>
            <div className="mt-1.5 flex h-2 overflow-hidden rounded-full bg-muted">
              {TASK_STATUS.map((s) => {
                const count = tasks.byStatus?.[s.key] ?? 0;
                const width = tasks.total ? (count / tasks.total) * 100 : 0;
                if (!count) return null;
                return <div key={s.key} className={cn("h-full", s.color)} style={{ width: `${width}%` }} title={`${count} ${s.label}`} />;
              })}
            </div>
            <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-micro text-muted-foreground">
              {TASK_STATUS.map((s) => {
                const count = tasks.byStatus?.[s.key] ?? 0;
                if (!count) return null;
                return (
                  <span key={s.key} className="inline-flex items-center gap-1">
                    <span className={cn("size-2 rounded-full", s.color)} /> {count} {s.label}
                  </span>
                );
              })}
              {tasks.open === 0 && (
                <span className="inline-flex items-center gap-1 font-bold text-emerald-500">
                  <CheckCircle2 className="size-3" /> all work complete
                </span>
              )}
            </div>
          </div>
        )}
      </div>

      {/* ── billing snapshot (frozen at generation) ─────────────────────── */}
      {report.billing && (
        <div className="mx-4 mt-3.5 rounded-2xl border border-border/70 bg-muted/20 px-3.5 py-3 sm:mx-5">
          <p className="text-micro font-bold uppercase tracking-wide text-muted-foreground">
            Billing in this period{report.campaignLabel ? " · project-wide (not campaign-filtered)" : ""}
          </p>
          <div className="mt-2 grid grid-cols-3 gap-3">
            <div>
              <p className="text-micro text-muted-foreground">Invoiced</p>
              <p className="text-body-lg font-bold tabular-nums">{formatBDT(report.billing.invoiced)}</p>
            </div>
            <div>
              <p className="text-micro text-muted-foreground">Collected</p>
              <p className="text-body-lg font-bold tabular-nums text-emerald-600 dark:text-emerald-400">{formatBDT(report.billing.collected)}</p>
            </div>
            <div>
              <p className="text-micro text-muted-foreground">Outstanding</p>
              <p className={cn("text-body-lg font-bold tabular-nums", report.billing.outstanding > 0 ? "text-amber-600 dark:text-amber-400" : "")}>{formatBDT(report.billing.outstanding)}</p>
            </div>
          </div>
          {(report.billing.byCurrency?.length ?? 0) > 1 && (
            <p className="mt-2 text-micro text-muted-foreground">
              {report.billing.byCurrency!.map((b) => `${b.currency}: ${formatBDT(b.invoiced)} invoiced · ${formatBDT(b.collected)} collected`).join("  ·  ")}
            </p>
          )}
          {report.billing.note && <p className="mt-1 text-micro text-muted-foreground/70">{report.billing.note}</p>}
        </div>
      )}

      {/* ── delivered / open ───────────────────────────────────────────────── */}
      <div className="grid gap-3 px-4 py-3.5 sm:px-5 lg:grid-cols-2">
        <section className="rounded-2xl border border-emerald-500/20 bg-emerald-500/[0.04] p-2.5">
          <div className="flex items-center justify-between gap-2 px-0.5">
            <p className="inline-flex items-center gap-1.5 text-meta font-bold text-emerald-600 dark:text-emerald-400">
              <span className="flex size-5 items-center justify-center rounded-full bg-emerald-500/15">
                <CheckCircle2 className="size-3.5" />
              </span>
              Delivered
            </p>
            <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-micro font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
              {completed.length}
            </span>
          </div>
          {!completed.length ? (
            <p className="px-1 py-4 text-center text-meta text-muted-foreground">
              Nothing delivered in this period.
            </p>
          ) : (
            <>
              {deliveredVisibleGroups.map((g) => (
                <div key={g.label} className="mt-2">
                  {groupBy !== "NONE" && (
                    <p className="px-1 pb-1 text-micro font-bold uppercase tracking-wide text-muted-foreground">
                      {g.label} · {g.items.length}
                    </p>
                  )}
                  <ul className="flex flex-col gap-1.5">
                    {g.items.map((item, index) => (
                      <WorkItem
                        key={item.deliverableId ?? `done-${g.label}-${index}`}
                        item={item}
                        delivered
                      />
                    ))}
                  </ul>
                </div>
              ))}
              {completed.length > 4 && (
                <button
                  type="button"
                  onClick={() => setShowAllWork((v) => !v)}
                  className="mt-2 w-full rounded-lg py-1 text-micro font-bold text-emerald-600 transition-colors hover:bg-emerald-500/10 dark:text-emerald-400"
                >
                  {showAllWork ? "Show less" : `Show all ${completed.length}`}
                </button>
              )}
            </>
          )}
        </section>

        <section className="rounded-2xl border border-border/70 bg-muted/20 p-2.5">
          <div className="flex items-center justify-between gap-2 px-0.5">
            <p className="inline-flex items-center gap-1.5 text-meta font-bold text-foreground/80">
              <span className="flex size-5 items-center justify-center rounded-full bg-muted text-muted-foreground">
                <Clock className="size-3.5" />
              </span>
              Still open
            </p>
            <span className="rounded-full bg-muted px-2 py-0.5 text-micro font-bold tabular-nums text-muted-foreground">
              {pending.length}
            </span>
          </div>
          {!pending.length ? (
            <p className="px-1 py-4 text-center text-meta font-semibold text-emerald-500">
              Every committed deliverable has shipped.
            </p>
          ) : (
            <>
              {pendingVisibleGroups.map((g) => (
                <div key={g.label} className="mt-2">
                  {groupBy !== "NONE" && (
                    <p className="px-1 pb-1 text-micro font-bold uppercase tracking-wide text-muted-foreground">
                      {g.label} · {g.items.length}
                    </p>
                  )}
                  <ul className="flex flex-col gap-1.5">
                    {g.items.map((item, index) => (
                      <WorkItem
                        key={item.deliverableId ?? `open-${g.label}-${index}`}
                        item={item}
                        delivered={false}
                      />
                    ))}
                  </ul>
                </div>
              ))}
              {pending.length > 4 && (
                <button
                  type="button"
                  onClick={() => setShowAllWork((v) => !v)}
                  className="mt-2 w-full rounded-lg py-1 text-micro font-bold text-muted-foreground transition-colors hover:bg-muted"
                >
                  {showAllWork ? "Show less" : `Show all ${pending.length}`}
                </button>
              )}
            </>
          )}
        </section>
      </div>

      {/* ── production + delivery timetable ───────────────────────────────── */}
      {(shoots.length > 0 || completed.length > 0) && (
        <section className="mx-4 mb-3.5 rounded-2xl border border-border/70 bg-card sm:mx-5">
          <div className="flex flex-wrap items-center gap-2 border-b border-border/60 px-3 py-2.5">
            <span className="flex size-7 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <CalendarDays className="size-4" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-meta font-bold">Production &amp; delivery timetable</p>
              <p className="text-micro text-muted-foreground">
                Shoot days and hand-off dates inside {formatDate(report.periodStart)} – {formatDate(report.periodEnd)}
              </p>
            </div>
            {summary?.shoots && summary.shoots.count > 0 && (
              <div className="flex flex-wrap gap-1">
                <span className="rounded-full bg-violet-500/10 px-2 py-0.5 text-micro font-bold text-violet-600 dark:text-violet-400">
                  {summary.shoots.count} shoot day{summary.shoots.count === 1 ? "" : "s"}
                </span>
                {!!summary.shoots.deliverablesCovered && (
                  <span className="rounded-full bg-muted px-2 py-0.5 text-micro font-bold text-muted-foreground">
                    {summary.shoots.deliverablesCovered} covered
                  </span>
                )}
              </div>
            )}
          </div>

          {shoots.length > 0 && (
            <ol className="relative px-3 py-2.5 sm:px-4">
              {visibleShoots.map((s, index) => (
                <li key={s.id} className="relative flex gap-3 pb-3 last:pb-0">
                  {index < visibleShoots.length - 1 && (
                    <span className="absolute left-[19px] top-10 h-[calc(100%-1.5rem)] w-px bg-border" />
                  )}
                  <div className="z-10 flex w-10 shrink-0 flex-col items-center rounded-lg border border-violet-500/25 bg-violet-500/10 py-1">
                    <span className="text-[9px] font-bold tracking-wide text-violet-500">{monthShort(s.date)}</span>
                    <span className="font-heading text-body font-bold leading-tight tabular-nums">{dayNumber(s.date)}</span>
                  </div>
                  <div className="min-w-0 flex-1 pt-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-meta font-bold">{s.title}</span>
                      <span className={cn("rounded-full border px-1.5 py-px text-micro font-bold uppercase tracking-wide", SHOOT_STATUS_STYLE[s.status] ?? SHOOT_STATUS_STYLE.PLANNED)}>
                        {s.status.toLowerCase().replace("_", " ")}
                      </span>
                      <span className="rounded-full bg-muted px-1.5 py-px text-micro font-semibold text-muted-foreground">
                        {s.duration === "FULL_DAY" ? "Full day" : "Half day"}
                      </span>
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-micro text-muted-foreground">
                      {(s.callTime || s.wrapTime) && (
                        <span className="inline-flex items-center gap-1">
                          <Clock className="size-3" /> {s.callTime ?? "—"}{s.wrapTime ? `–${s.wrapTime}` : ""}
                        </span>
                      )}
                      {s.location && (
                        <span className="inline-flex min-w-0 items-center gap-1">
                          <MapPin className="size-3 shrink-0" />
                          <span className="truncate">{s.location}</span>
                        </span>
                      )}
                      {s.crew.length > 0 && (
                        <span className="inline-flex items-center gap-1">
                          <Users className="size-3" /> {s.crew.length} crew
                        </span>
                      )}
                      {s.equipment.length > 0 && (
                        <span className="inline-flex items-center gap-1">
                          <Package className="size-3" /> {s.equipment.length} gear
                        </span>
                      )}
                    </div>
                  </div>
                </li>
              ))}
              {shoots.length > 5 && (
                <button
                  type="button"
                  onClick={() => setShowAllShoots((v) => !v)}
                  className="mt-1 w-full rounded-lg py-1 text-micro font-bold text-primary transition-colors hover:bg-primary/5"
                >
                  {showAllShoots ? "Show fewer shoot days" : `Show all ${shoots.length} shoot days`}
                </button>
              )}
            </ol>
          )}

          {completed.length > 0 && (
            <div className="border-t border-dashed border-border/60 px-3 py-2.5 sm:px-4">
              <p className="mb-1.5 inline-flex items-center gap-1 text-micro font-bold uppercase tracking-wide text-muted-foreground">
                <Rocket className="size-3.5" /> Delivery schedule
              </p>
              <div className="flex flex-col divide-y divide-border/50">
                {completed.slice(0, 8).map((item, index) => (
                  <div key={item.deliverableId ?? `tray-${index}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5 text-micro">
                    <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-500">
                      <CheckCircle2 className="size-3" />
                    </span>
                    <span className="min-w-0 flex-1 truncate text-meta font-semibold">{item.topic || item.title}</span>
                    {(item.shoots ?? []).length > 0 && (
                      <span className="inline-flex items-center gap-1 text-violet-500">
                        <Camera className="size-3" /> {(item.shoots ?? []).map((s) => formatDate(s.date)).join(", ")}
                      </span>
                    )}
                    {item.completedAt && (
                      <span className="inline-flex items-center gap-1 font-semibold text-emerald-600 dark:text-emerald-400">
                        delivered {formatDate(item.completedAt)}
                      </span>
                    )}
                    {item.publishAt && (
                      <span className="inline-flex items-center gap-1 text-sky-500">
                        <Rocket className="size-3" /> live {formatDate(item.publishAt)}
                      </span>
                    )}
                  </div>
                ))}
              </div>
              {completed.length > 8 && (
                <p className="mt-1 text-micro text-muted-foreground">
                  +{completed.length - 8} more delivered items in the full PDF.
                </p>
              )}
            </div>
          )}
        </section>
      )}

      {/* ── breakdown by type ─────────────────────────────────────────────── */}
      {summary?.byKind && Object.keys(summary.byKind).length > 0 && (
        <div className="px-4 pb-3.5 sm:px-5">
          <section className="rounded-2xl border border-border/70 bg-gradient-to-br from-muted/25 to-transparent p-3">
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div>
                <p className="text-micro font-bold uppercase tracking-wide text-muted-foreground">
                  Breakdown by type
                </p>
                <p className="text-micro text-muted-foreground/80">
                  Committed vs delivered across the whole project scope
                </p>
              </div>
              <span className="rounded-full border border-border bg-card px-2 py-0.5 text-micro font-bold">
                {deliveredAll}/{total} delivered overall
              </span>
            </div>

            <div className="mt-2.5 flex flex-wrap gap-2">
              {Object.entries(summary.byKind)
                .sort((a, b) => b[1].total - a[1].total)
                .map(([kind, bucket]) => {
                  const pct = bucket.total ? Math.round((bucket.delivered / bucket.total) * 100) : 0;
                  const ring = 2 * Math.PI * 14;
                  return (
                    <div
                      key={kind}
                      className={cn(
                        "relative min-w-[120px] flex-1 overflow-hidden rounded-xl border p-2.5",
                        KIND_TILE[kind] ?? KIND_TILE.OTHER
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-micro font-bold uppercase tracking-wide">
                          {KIND_LABEL[kind] ?? kind}
                        </span>
                        <span className="font-heading text-body font-bold tabular-nums">
                          {bucket.delivered}/{bucket.total}
                        </span>
                      </div>
                      <div className="mt-1.5 flex items-center gap-2">
                        <div className="relative size-11 shrink-0">
                          <svg viewBox="0 0 36 36" className="size-11 -rotate-90">
                            <circle
                              cx="18"
                              cy="18"
                              r="14"
                              fill="none"
                              strokeWidth="4"
                              className="stroke-border"
                            />
                            {pct > 0 && (
                              <circle
                                cx="18"
                                cy="18"
                                r="14"
                                fill="none"
                                strokeWidth="4"
                                strokeLinecap="round"
                                strokeDasharray={`${(pct / 100) * ring} ${ring}`}
                                className={
                                  pct >= 100
                                    ? "stroke-emerald-500"
                                    : pct >= 40
                                      ? "stroke-amber-400"
                                      : "stroke-primary"
                                }
                              />
                            )}
                          </svg>
                          <span className="absolute inset-0 flex items-center justify-center text-[0.62rem] font-bold tabular-nums">
                            {pct}%
                          </span>
                        </div>
                        <div className="min-w-0 text-micro">
                          <p className="font-semibold">{bucket.delivered} delivered</p>
                          <p className="text-muted-foreground">{bucket.pending} open</p>
                        </div>
                      </div>
                    </div>
                  );
                })}
            </div>

            {(Object.keys(summary.byWorkType ?? {}).length > 1 ||
              (summary.byCampaign?.length ?? 0) > 1) && (
              <div
                className={cn(
                  "mt-3 grid gap-3",
                  Object.keys(summary.byWorkType ?? {}).length > 1 &&
                    (summary.byCampaign?.length ?? 0) > 1 &&
                    "sm:grid-cols-2"
                )}
              >
                {Object.keys(summary.byWorkType ?? {}).length > 1 && (
                  <div className="rounded-xl border border-border/60 bg-card p-2.5">
                    <p className="mb-1.5 text-micro font-bold uppercase tracking-wide text-muted-foreground">
                      By work type
                    </p>
                    <div className="flex flex-col gap-1.5">
                      {Object.entries(summary.byWorkType ?? {})
                        .sort((a, b) => b[1].total - a[1].total)
                        .map(([name, bucket]) => {
                          const pct = bucket.total
                            ? Math.round((bucket.delivered / bucket.total) * 100)
                            : 0;
                          return (
                            <div key={name}>
                              <div className="flex items-center justify-between gap-2 text-micro">
                                <span className="truncate font-semibold">{name}</span>
                                <span className="shrink-0 font-bold tabular-nums">
                                  {bucket.delivered}/{bucket.total}
                                </span>
                              </div>
                              <div className="mt-0.5 h-1 overflow-hidden rounded-full bg-muted">
                                <div
                                  className={cn(
                                    "h-full rounded-full",
                                    pct >= 100 ? "bg-emerald-500" : "bg-primary"
                                  )}
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                            </div>
                          );
                        })}
                    </div>
                  </div>
                )}
                {(summary.byCampaign?.length ?? 0) > 1 && (
                  <div className="rounded-xl border border-border/60 bg-card p-2.5">
                    <p className="mb-1.5 text-micro font-bold uppercase tracking-wide text-muted-foreground">
                      By campaign
                    </p>
                    <div className="flex flex-col gap-1">
                      {summary.byCampaign?.map((c) => (
                        <div
                          key={c.campaignId ?? c.name}
                          className="flex items-center justify-between gap-2 text-micro"
                        >
                          <span className="truncate">{c.name}</span>
                          <span className="shrink-0 font-bold tabular-nums">
                            {c.delivered}/{c.total}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      )}

      {/* ── notes ──────────────────────────────────────────────────────────── */}
      <div className="px-4 pb-4 sm:px-5">
        {notesEdit ? (
          <div className="rounded-2xl border border-primary/25 bg-primary/[0.03] p-2.5">
            <p className="mb-1.5 inline-flex items-center gap-1 text-micro font-bold uppercase tracking-wide text-primary">
              <Sparkles className="size-3.5" /> PM notes
            </p>
            <Textarea
              value={notesDraft}
              onChange={(e) => setNotesDraft(e.target.value)}
              placeholder="Highlights, risks, next steps (client-facing)…"
              className="min-h-16"
              maxLength={4000}
            />
            <div className="mt-1.5 flex justify-end gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setNotesEdit(false);
                  setNotesDraft(report.pmNotes ?? "");
                }}
                className="rounded-lg px-2 py-1 text-meta font-bold text-muted-foreground hover:bg-muted"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={saveNotes}
                disabled={busy}
                className="rounded-lg bg-brand-gradient px-2.5 py-1 text-meta font-bold text-white disabled:opacity-60"
              >
                {busy ? "Saving…" : "Save notes"}
              </button>
            </div>
          </div>
        ) : report.pmNotes ? (
          <button
            type="button"
            onClick={() => {
              setNotesDraft(report.pmNotes ?? "");
              setNotesEdit(true);
            }}
            className="w-full rounded-2xl border border-primary/20 bg-primary/[0.035] px-3 py-2.5 text-left transition-colors hover:border-primary/35"
            title="Click to edit"
          >
            <span className="inline-flex items-center gap-1 text-micro font-bold uppercase tracking-wide text-primary">
              <Sparkles className="size-3.5" /> PM notes
            </span>
            <p className="mt-1 whitespace-pre-wrap text-meta text-foreground/85">{report.pmNotes}</p>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => {
              setNotesDraft("");
              setNotesEdit(true);
            }}
            className="inline-flex items-center gap-1 text-meta font-bold text-primary hover:underline"
          >
            <Sparkles className="size-3.5" /> Add PM notes for the client
          </button>
        )}

        <p className="mt-3 flex items-center gap-1.5 border-t border-dashed border-border/60 pt-2 text-micro text-muted-foreground">
          <FileText className="size-3 shrink-0" />
          Frozen snapshot — later edits never rewrite this report. {completed.length + pending.length} item
          {completed.length + pending.length === 1 ? "" : "s"} · {shoots.length} shoot day
          {shoots.length === 1 ? "" : "s"}.
        </p>
      </div>
    </article>
  );
}
