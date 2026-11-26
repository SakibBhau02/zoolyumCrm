"use client";

import { useMemo, useState } from "react";
import {
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  ClipboardPaste,
  Clapperboard,
  Link2,
  Plus,
  Settings2,
  Trash2,
  UserRound,
} from "lucide-react";
import { apiFetch } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { formatDate } from "@/lib/format";
import { Btn } from "@/components/table";
import { ChipGroup, Field, Input, Select, Textarea } from "@/components/ui";
import { EmptyState, cn } from "@/components/shared";
import type {
  DeliverableCampaignRef,
  DeliverableChannel,
  DeliverableKind,
  DeliverableType,
  ProjectDeliverable,
} from "@/lib/types";
import { PLATFORMS, PLATFORM_LABEL } from "@/components/calendar/types";
import { AssignTasksModal } from "./assign-tasks-modal";
import { BulkDeliverablesModal } from "./bulk-deliverables-modal";
import { CampaignQuickCreate } from "./campaign-quick-create";
import { WorkTypesModal } from "./work-types-modal";
import {
  CHANNELS,
  CHANNEL_LABEL,
  CHANNEL_STYLE,
  KINDS,
  KIND_LABEL,
  KIND_STYLE,
  dayKeyOf,
} from "./deliverable-meta";

export { KINDS, KIND_LABEL, KIND_STYLE } from "./deliverable-meta";

const STATUS_STYLE: Record<string, string> = {
  DELIVERED: "bg-emerald-500",
  IN_PROGRESS: "bg-amber-400",
  PENDING: "bg-muted-foreground/30",
};

type Draft = {
  title: string;
  kind: DeliverableKind | "";
  workTypeId: string;
  channel: DeliverableChannel | "";
  platforms: string[];
  topic: string;
  objective: string;
  campaignId: string;
  ownerId: string;
  startDate: string;
  dueDate: string;
  publishAt: string;
  plannedShootDays: string;
  /** Every linked shoot — manual and auto — so the picker starts truthful. */
  shootIds: string[];
  clientVisible: boolean;
  description: string;
};

const draftFrom = (d: ProjectDeliverable): Draft => ({
  title: d.title,
  kind: d.kind ?? "",
  workTypeId: d.workTypeId ?? "",
  channel: d.channel ?? "",
  platforms: d.platforms ?? [],
  topic: d.topic ?? "",
  objective: d.objective ?? "",
  campaignId: d.campaignId ?? "",
  ownerId: d.ownerId ?? "",
  startDate: dayKeyOf(d.startDate),
  dueDate: dayKeyOf(d.dueDate),
  publishAt: dayKeyOf(d.publishAt),
  plannedShootDays: d.plannedShootDays == null ? "" : String(d.plannedShootDays),
  shootIds: (d.shootLinks ?? []).map((l) => l.shoot.id),
  clientVisible: d.clientVisible,
  description: d.description ?? "",
});

export function DeliverablesTab({
  projectId,
  clientId,
  deliverables,
  employees,
  shoots = [],
  onChanged,
  notify,
}: {
  projectId: string;
  clientId?: string | null;
  deliverables: ProjectDeliverable[];
  employees: { id: string; name: string; roleTitle?: string | null; employmentStatus?: string }[];
  /** Project call-sheets: a deliverable can point at the days it was shot. */
  shoots?: {
    id: string;
    title: string;
    shootDate: string;
    endDate?: string | null;
    status: string;
  }[];
  onChanged: () => void;
  notify: (message: string) => void;
}) {
  const { data: campaignData, mutate: mutateCampaigns } = useApi<any[]>(
    `/calendar/campaigns?clientId=${clientId ?? ""}`
  );
  const { data: typeData, mutate: mutateTypes } = useApi<DeliverableType[]>("/flow/deliverable-types");
  const workTypes = useMemo(() => typeData ?? [], [typeData]);

  const campaigns: DeliverableCampaignRef[] = useMemo(
    () =>
      (campaignData ?? [])
        .filter((c) => !clientId || c.clientId === clientId)
        .map((c) => ({ id: c.id, name: c.name })),
    [campaignData, clientId]
  );

  const [title, setTitle] = useState("");
  const [addKind, setAddKind] = useState<DeliverableKind>("GRAPHIC");
  const [addWorkType, setAddWorkType] = useState("");
  const [addCampaign, setAddCampaign] = useState("");
  const [busy, setBusy] = useState(false);

  const [kindFilter, setKindFilter] = useState<"" | DeliverableKind>("");
  const [workTypeFilter, setWorkTypeFilter] = useState("");
  const [campaignFilter, setCampaignFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [query, setQuery] = useState("");

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  /** Only send shootIds when the picker was actually touched, so a normal
   *  field edit never rewrites an auto-linked shoot day as a manual pick. */
  const [shootTouched, setShootTouched] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [assignOpen, setAssignOpen] = useState(false);
  const [assignCompleted, setAssignCompleted] = useState(false);
  const [campaignOpen, setCampaignOpen] = useState(false);
  const [typesOpen, setTypesOpen] = useState(false);

  /** Work types that fit the chosen family — never offer "Short-form video" under Graphic. */
  const typesFor = (kind: DeliverableKind | "") =>
    workTypes.filter((t) => !kind || t.kind === kind);

  const ownerName = useMemo(() => {
    const map = new Map(employees.map((e) => [e.id, e.name]));
    return (id: string | null) => (id ? map.get(id) ?? "Unknown" : null);
  }, [employees]);

  const counts = useMemo(() => {
    const out: Record<string, { delivered: number; total: number }> = {};
    for (const d of deliverables) {
      const key = d.kind ?? "OTHER";
      out[key] ??= { delivered: 0, total: 0 };
      out[key].total++;
      if (d.status === "DELIVERED") out[key].delivered++;
    }
    return out;
  }, [deliverables]);

  /** Status board: commitments delivered and the task health behind them. */
  const board = useMemo(() => {
    let delivered = 0;
    let tasksTotal = 0;
    let tasksDone = 0;
    let tasksReview = 0;
    let shootDaysPlanned = 0;
    let shootDaysBooked = 0;
    for (const d of deliverables) {
      if (d.status === "DELIVERED") delivered++;
      shootDaysPlanned += d.plannedShootDays ?? 0;
      shootDaysBooked += (d.shootLinks ?? []).reduce((n, l) => {
        if (l.shoot.status === "CANCELLED") return n;
        const start = new Date(l.shoot.shootDate).getTime();
        const end = l.shoot.endDate ? new Date(l.shoot.endDate).getTime() : start;
        return n + Math.max(1, Math.round((end - start) / 86400000) + 1);
      }, 0);
      for (const t of d.tasks ?? []) {
        tasksTotal++;
        if (t.status === "DONE") tasksDone++;
        if (t.status === "REVIEW") tasksReview++;
      }
    }
    return {
      delivered,
      total: deliverables.length,
      pct: deliverables.length ? Math.round((delivered / deliverables.length) * 100) : 0,
      tasksTotal,
      tasksDone,
      tasksReview,
      shootDaysPlanned,
      shootDaysBooked,
    };
  }, [deliverables]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return deliverables.filter(
      (d) =>
        (!kindFilter || (d.kind ?? "OTHER") === kindFilter) &&
        (!workTypeFilter || d.workTypeId === workTypeFilter) &&
        (!campaignFilter || d.campaignId === campaignFilter) &&
        (!statusFilter || d.status === statusFilter) &&
        (!q ||
          d.title.toLowerCase().includes(q) ||
          (d.topic ?? "").toLowerCase().includes(q) ||
          (d.objective ?? "").toLowerCase().includes(q) ||
          (d.workType?.name ?? "").toLowerCase().includes(q))
    );
  }, [deliverables, kindFilter, workTypeFilter, campaignFilter, statusFilter, query]);

  const toggleSelect = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const allVisibleSelected = visible.length > 0 && visible.every((d) => selected.has(d.id));
  const toggleAllVisible = () =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) visible.forEach((d) => next.delete(d.id));
      else visible.forEach((d) => next.add(d.id));
      return next;
    });

  const selectedDeliverables = deliverables.filter((d) => selected.has(d.id));

  const add = async () => {
    if (!title.trim()) return;
    setBusy(true);
    try {
      await apiFetch(`/flow/projects/${projectId}/deliverables`, {
        method: "POST",
        body: JSON.stringify({
          title: title.trim(),
          kind: addKind,
          workTypeId: addWorkType || undefined,
          campaignId: addCampaign || undefined,
        }),
      });
      setTitle("");
      notify("Deliverable added");
      onChanged();
    } catch (e: any) {
      notify(e?.message ?? "Could not add the deliverable");
    } finally {
      setBusy(false);
    }
  };

  const openEditor = (d: ProjectDeliverable) => {
    if (expanded === d.id) {
      setExpanded(null);
      setDraft(null);
      setShootTouched(false);
      return;
    }
    setExpanded(d.id);
    setDraft(draftFrom(d));
    setShootTouched(false);
  };

  const saveDraft = async (d: ProjectDeliverable) => {
    if (!draft) return;
    if (!draft.title.trim()) return notify("Title cannot be empty");
    setSavingId(d.id);
    try {
      await apiFetch(`/flow/deliverables/${d.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          title: draft.title.trim(),
          kind: draft.kind || undefined,
          workTypeId: draft.workTypeId || null,
          channel: draft.channel || null,
          platforms: draft.platforms,
          topic: draft.topic.trim() || null,
          objective: draft.objective.trim() || null,
          campaignId: draft.campaignId || null,
          ownerId: draft.ownerId || null,
          startDate: draft.startDate || null,
          dueDate: draft.dueDate || null,
          publishAt: draft.publishAt || null,
          plannedShootDays:
            draft.plannedShootDays === "" ? null : Math.max(0, Number(draft.plannedShootDays)),
          clientVisible: draft.clientVisible,
          description: draft.description.trim() || null,
          ...(shootTouched ? { shootIds: draft.shootIds } : {}),
        }),
      });
      setExpanded(null);
      setDraft(null);
      setShootTouched(false);
      notify("Deliverable updated");
      onChanged();
    } catch (e: any) {
      notify(e?.message ?? "Could not save");
    } finally {
      setSavingId(null);
    }
  };

  const setStatus = async (d: ProjectDeliverable, status: string) => {
    try {
      await apiFetch(`/flow/deliverables/${d.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      notify(status === "DELIVERED" ? "Marked delivered" : "Reopened");
      onChanged();
    } catch (e: any) {
      notify(e?.message ?? "Could not update the status");
    }
  };

  const remove = async (d: ProjectDeliverable) => {
    if (!window.confirm(`Delete "${d.topic ?? d.title}"? Linked tasks stay, but lose the link.`)) return;
    try {
      await apiFetch(`/flow/deliverables/${d.id}`, { method: "DELETE" });
      setSelected((prev) => {
        const next = new Set(prev);
        next.delete(d.id);
        return next;
      });
      notify("Deliverable removed");
      onChanged();
    } catch (e: any) {
      notify(e?.message ?? "Could not delete");
    }
  };

  const togglePlatform = (draftValue: Draft, platform: string) =>
    setDraft({
      ...draftValue,
      platforms: draftValue.platforms.includes(platform)
        ? draftValue.platforms.filter((p) => p !== platform)
        : [...draftValue.platforms, platform],
    });

  return (
    <div className="flex flex-col gap-3">
      {/* ── status board: commitments vs work done ── */}
      {deliverables.length > 0 && (
        <div className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-border/60 bg-border/40 sm:grid-cols-4">
          <div className="bg-card px-3 py-2">
            <p className="text-micro font-bold uppercase tracking-wide text-muted-foreground">Delivered</p>
            <div className="mt-0.5 flex items-baseline gap-1.5">
              <span className="font-heading text-body-lg font-bold tabular-nums">{board.delivered}/{board.total}</span>
              <span className="text-micro font-semibold text-muted-foreground">{board.pct}%</span>
            </div>
            <div className="mt-1 h-1 overflow-hidden rounded-full bg-muted">
              <div
                className={cn("h-full rounded-full", board.pct >= 100 ? "bg-emerald-500" : "bg-primary")}
                style={{ width: `${board.pct}%` }}
              />
            </div>
          </div>
          <div className="bg-card px-3 py-2">
            <p className="text-micro font-bold uppercase tracking-wide text-muted-foreground">Tasks</p>
            <p className="mt-0.5 font-heading text-body-lg font-bold tabular-nums">
              {board.tasksDone}/{board.tasksTotal}
            </p>
            <p className="mt-0.5 text-micro text-muted-foreground">
              {board.tasksTotal ? `${board.tasksTotal - board.tasksDone} still open` : "no tasks linked yet"}
            </p>
          </div>
          <div className="bg-card px-3 py-2">
            <p className="text-micro font-bold uppercase tracking-wide text-muted-foreground">In review</p>
            <p className={cn("mt-0.5 font-heading text-body-lg font-bold tabular-nums", board.tasksReview ? "text-amber-500" : "")}>
              {board.tasksReview}
            </p>
            <p className="mt-0.5 text-micro text-muted-foreground">waiting for approval</p>
          </div>
          <div className="bg-card px-3 py-2">
            <p className="text-micro font-bold uppercase tracking-wide text-muted-foreground">Shoot days</p>
            <p className="mt-0.5 font-heading text-body-lg font-bold tabular-nums">
              {board.shootDaysBooked}
              <span className="text-micro font-semibold text-muted-foreground"> booked</span>
            </p>
            <p className="mt-0.5 text-micro text-muted-foreground">{board.shootDaysPlanned} planned</p>
          </div>
        </div>
      )}

      {/* ── add row ── */}
      <div className="flex flex-col gap-2 rounded-2xl border border-border/60 p-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <Input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && add()}
            placeholder="Deliverable — e.g. 30-sec brand film, 12 social creatives…"
            className="min-w-40 flex-1"
            maxLength={200}
          />
          <Select
            value={addWorkType}
            onChange={(e) => setAddWorkType(e.target.value)}
            className="!py-2 text-meta sm:!w-56"
            aria-label="Work type for the new deliverable"
          >
            <option value="">Type — pick family first</option>
            {typesFor(addKind).map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </Select>
          <Select
            value={addCampaign}
            onChange={(e) => setAddCampaign(e.target.value)}
            className="!py-2 text-meta sm:!w-44"
            aria-label="Campaign for the new deliverable"
          >
            <option value="">No campaign</option>
            {campaigns.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
          <Btn variant="primary" onClick={add} className={busy ? "opacity-50" : ""}>
            <Plus className="size-3.5" /> Add
          </Btn>
          <Btn variant="outline" onClick={() => setBulkOpen(true)}>
            <ClipboardPaste className="size-3.5" /> Bulk paste
          </Btn>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ChipGroup
            value={addKind}
            onChange={(v) => {
              setAddKind(v);
              // A work type from another family is never valid.
              if (addWorkType && !typesFor(v).some((t) => t.id === addWorkType)) setAddWorkType("");
            }}
            options={KINDS}
            size="sm"
          />
          <button
            type="button"
            onClick={() => setCampaignOpen(true)}
            className="inline-flex items-center gap-1 rounded-lg border border-dashed border-border px-2 py-1 text-micro font-bold text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary"
          >
            <Plus className="size-3" /> New campaign
          </button>
          <button
            type="button"
            onClick={() => setTypesOpen(true)}
            className="ml-auto inline-flex items-center gap-1 rounded-lg px-2 py-1 text-micro font-bold text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            title="Add or retire work types"
          >
            <Settings2 className="size-3" /> Work types
          </button>
        </div>
      </div>

      {/* ── summary + filters ── */}
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => {
            setKindFilter("");
            setWorkTypeFilter("");
            setCampaignFilter("");
            setStatusFilter("");
            setQuery("");
          }}
          className={cn(
            "rounded-full border px-2.5 py-1 text-micro font-bold transition-colors",
            !kindFilter && !workTypeFilter && !campaignFilter && !statusFilter && !query
              ? "border-primary/40 bg-primary/10 text-primary"
              : "border-border text-muted-foreground hover:text-foreground"
          )}
        >
          All {deliverables.length}
        </button>
        {KINDS.filter((k) => counts[k.value]).map((k) => (
          <button
            key={k.value}
            type="button"
            onClick={() => setKindFilter(kindFilter === k.value ? "" : k.value)}
            className={cn(
              "rounded-full border px-2.5 py-1 text-micro font-bold transition-colors",
              kindFilter === k.value
                ? "border-primary/40 bg-primary/10 text-primary"
                : "border-border text-muted-foreground hover:text-foreground"
            )}
          >
            {k.label} {counts[k.value].delivered}/{counts[k.value].total}
          </button>
        ))}
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search topic, type or objective…"
            className="max-w-56 !py-1 text-meta"
          />
          {workTypes.length > 0 && (
            <Select
              value={workTypeFilter}
              onChange={(e) => setWorkTypeFilter(e.target.value)}
              className="!w-48 !py-1 text-meta"
              aria-label="Filter by work type"
            >
              <option value="">All work types</option>
              {workTypes.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </Select>
          )}
          {campaigns.length > 0 && (
            <Select
              value={campaignFilter}
              onChange={(e) => setCampaignFilter(e.target.value)}
              className="!w-40 !py-1 text-meta"
              aria-label="Filter by campaign"
            >
              <option value="">All campaigns</option>
              {campaigns.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          )}
          <Select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="!w-32 !py-1 text-meta"
            aria-label="Filter by status"
          >
            <option value="">Any status</option>
            <option value="PENDING">Pending</option>
            <option value="IN_PROGRESS">In progress</option>
            <option value="DELIVERED">Delivered</option>
          </Select>
        </div>
      </div>

      {/* ── selection bar ── */}
      {selected.size > 0 && (
        <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 rounded-xl border border-primary/30 bg-primary/5 px-3 py-2 backdrop-blur">
          <span className="text-meta font-bold text-primary">{selected.size} selected</span>
          <Btn variant="primary" onClick={() => setAssignOpen(true)}>
            <UserRound className="size-3.5" /> Assign as tasks
          </Btn>
          <button
            type="button"
            onClick={() => setSelected(new Set())}
            className="rounded-lg px-2 py-1 text-meta font-bold text-muted-foreground transition-colors hover:bg-muted"
          >
            Clear
          </button>
          {selectedDeliverables.some((d) => (d.tasks?.length ?? 0) > 0) && (
            <span className="text-micro text-amber-500">
              {selectedDeliverables.filter((d) => (d.tasks?.length ?? 0) > 0).length} already linked
            </span>
          )}
        </div>
      )}

      {!deliverables.length ? (
        <EmptyState
          title="No deliverables yet"
          hint="Add what was promised in the proposal — bulk paste 8 social graphics and 4 short videos in one go."
        />
      ) : visible.length === 0 ? (
        <EmptyState title="Nothing matches this filter" hint="Clear the search or pick another type." />
      ) : (
        <div className="flex flex-col gap-1.5">
          <label className="flex cursor-pointer items-center gap-2 px-1 text-micro font-bold uppercase tracking-wide text-muted-foreground">
            <input
              type="checkbox"
              checked={allVisibleSelected}
              onChange={toggleAllVisible}
              className="size-3.5 accent-primary"
            />
            Select all shown ({visible.length})
          </label>

          {visible.map((d) => {
            const isOpen = expanded === d.id;
            const tasks = d.tasks ?? [];
            const tasksDone = tasks.filter((t) => t.status === "DONE").length;
            const shoots = (d.shootLinks ?? []).map((l) => l.shoot);
            const shootCount = shoots.length;
            const autoShootCount = (d.shootLinks ?? []).filter((l) => l.auto).length;
            return (
              <div
                key={d.id}
                className={cn(
                  "rounded-xl border border-border/60 px-3 py-2 transition-colors",
                  isOpen && "border-primary/30 bg-muted/10"
                )}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="checkbox"
                    checked={selected.has(d.id)}
                    onChange={() => toggleSelect(d.id)}
                    className="size-3.5 shrink-0 accent-primary"
                    aria-label={`Select ${d.title}`}
                  />
                  <span className={cn("size-2 shrink-0 rounded-full", STATUS_STYLE[d.status])} />
                  <button
                    type="button"
                    onClick={() => openEditor(d)}
                    className="flex min-w-0 flex-1 items-center gap-1 text-left"
                    title="Open the details"
                  >
                    {isOpen ? (
                      <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
                    ) : (
                      <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
                    )}
                    <span className="min-w-0 truncate text-body font-semibold">{d.title}</span>
                  </button>

                  <span
                    className={cn(
                      "rounded-full border px-2 py-0.5 text-micro font-bold uppercase tracking-wide",
                      KIND_STYLE[d.kind ?? "OTHER"]
                    )}
                  >
                    {d.workType?.name ?? KIND_LABEL[d.kind ?? "OTHER"]}
                  </span>

                  {d.channel && (
                    <span
                      className={cn(
                        "rounded-full border px-1.5 py-0.5 text-micro font-bold",
                        CHANNEL_STYLE[d.channel]
                      )}
                    >
                      {CHANNEL_LABEL[d.channel]}
                    </span>
                  )}

                  {tasks.length > 0 && (
                    <span className="rounded-full bg-muted px-1.5 py-0.5 text-micro font-bold text-muted-foreground">
                      {tasksDone}/{tasks.length} tasks
                    </span>
                  )}

                  {tasks.length === 0 ? (
                    d.status === "DELIVERED" ? (
                      <button
                        type="button"
                        onClick={() => setStatus(d, "PENDING")}
                        className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-micro font-bold text-emerald-500 transition-colors hover:bg-emerald-500/25"
                        title="Reopen"
                      >
                        <CheckCircle2 className="size-3" /> delivered
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setStatus(d, "DELIVERED")}
                        className="rounded-full bg-muted px-2 py-0.5 text-micro font-bold text-muted-foreground transition-colors hover:bg-emerald-500/15 hover:text-emerald-500"
                        title="Mark delivered"
                      >
                        mark delivered
                      </button>
                    )
                  ) : (
                    <span
                      className={cn(
                        "rounded-full px-2 py-0.5 text-micro font-bold",
                        d.status === "DELIVERED"
                          ? "bg-emerald-500/15 text-emerald-500"
                          : "bg-muted text-muted-foreground"
                      )}
                      title="Status follows the linked tasks — finish them to deliver"
                    >
                      {d.status === "DELIVERED" ? "delivered via tasks" : "auto from tasks"}
                    </span>
                  )}

                  <button
                    type="button"
                    onClick={() => remove(d)}
                    className="rounded-lg p-1 text-muted-foreground transition-colors hover:bg-rose-500/10 hover:text-rose-400"
                    title="Delete deliverable"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>

                {(d.topic ||
                  d.objective ||
                  d.campaign ||
                  d.publishAt ||
                  d.dueDate ||
                  d.ownerId ||
                  d.plannedShootDays != null ||
                  shoots.length > 0) && (
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 pl-6 text-micro text-muted-foreground">
                    {d.topic && <span className="font-semibold text-foreground/80">{d.topic}</span>}
                    {d.objective && <span>{d.objective}</span>}
                    {d.campaign && (
                      <span className="rounded-full border border-border px-1.5">{d.campaign.name}</span>
                    )}
                    {d.publishAt && (
                      <span className="inline-flex items-center gap-1 text-sky-500">
                        <CalendarDays className="size-3" /> goes live {formatDate(d.publishAt)}
                      </span>
                    )}
                    {d.dueDate && (
                      <span className="inline-flex items-center gap-1">
                        <CalendarDays className="size-3" /> due {formatDate(d.dueDate)}
                      </span>
                    )}
                    {(d.plannedShootDays != null || shoots.length > 0) && (
                      <span
                        className={cn(
                          "inline-flex items-center gap-1 rounded-full border px-1.5",
                          shoots.length > 0 ? "border-violet-500/40 text-violet-500" : "border-dashed border-border"
                        )}
                        title={shoots
                          .map((s) => `${s.title} · ${formatDate(s.shootDate)}${s.endDate ? ` → ${formatDate(s.endDate)}` : ""}`)
                          .join("\n")}
                      >
                        <Clapperboard className="size-3" />
                        {d.plannedShootDays ?? 0} planned
                        {shootCount ? ` · ${shootCount} date${shootCount === 1 ? "" : "s"} booked` : ""}
                        {autoShootCount ? ` · ${autoShootCount} auto` : ""}
                      </span>
                    )}
                    {d.ownerId && (
                      <span className="inline-flex items-center gap-1">
                        <UserRound className="size-3" /> {ownerName(d.ownerId)}
                      </span>
                    )}
                    {d.clientVisible && <span className="text-primary">client-visible</span>}
                  </div>
                )}

                {isOpen && draft && (
                  <div className="mt-2 rounded-xl border border-border/60 bg-card p-3">
                    <div className="grid gap-3 lg:grid-cols-2">
                      <Field label="Title">
                        <Input
                          value={draft.title}
                          onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                          maxLength={200}
                        />
                      </Field>
                      <Field label="Topic / concept" hint="What the piece is actually about">
                        <Input
                          value={draft.topic}
                          onChange={(e) => setDraft({ ...draft, topic: e.target.value })}
                          placeholder="e.g. Eid greeting post — peacock motif"
                          maxLength={200}
                        />
                      </Field>
                      <Field label="Objective" hint="Why it exists">
                        <Input
                          value={draft.objective}
                          onChange={(e) => setDraft({ ...draft, objective: e.target.value })}
                          placeholder="Awareness / Launch / Conversion…"
                          maxLength={200}
                        />
                      </Field>
                      <Field label="Campaign">
                        <div className="flex gap-1.5">
                          <Select
                            value={draft.campaignId}
                            onChange={(e) => setDraft({ ...draft, campaignId: e.target.value })}
                          >
                            <option value="">No campaign</option>
                            {campaigns.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.name}
                              </option>
                            ))}
                          </Select>
                          <Btn variant="outline" onClick={() => setCampaignOpen(true)} title="Create a campaign">
                            <Plus className="size-3.5" />
                          </Btn>
                        </div>
                      </Field>
                      <Field label="Owner" hint="Who is responsible">
                        <Select
                          value={draft.ownerId}
                          onChange={(e) => setDraft({ ...draft, ownerId: e.target.value })}
                        >
                          <option value="">Unassigned</option>
                          {employees.map((e) => (
                            <option key={e.id} value={e.id}>
                              {e.name}
                            </option>
                          ))}
                        </Select>
                      </Field>
                      <Field label="Work type" hint="Short-form vs master, social vs website">
                        <Select
                          value={draft.workTypeId}
                          onChange={(e) => {
                            const id = e.target.value;
                            const t = workTypes.find((w) => w.id === id);
                            setDraft({
                              ...draft,
                              workTypeId: id,
                              // The family follows the chosen type.
                              kind: t?.kind ?? draft.kind,
                              channel: draft.channel || (t?.defaultChannel ?? ""),
                              plannedShootDays:
                                draft.plannedShootDays === "" && t?.defaultShootDays != null
                                  ? String(t.defaultShootDays)
                                  : draft.plannedShootDays,
                            });
                          }}
                        >
                          <option value="">No work type</option>
                          {typesFor(draft.kind).map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.name}
                            </option>
                          ))}
                        </Select>
                      </Field>
                      <Field label="Channel" hint="Where it ships">
                        <Select
                          value={draft.channel}
                          onChange={(e) =>
                            setDraft({ ...draft, channel: e.target.value as DeliverableChannel | "" })
                          }
                        >
                          <option value="">No channel</option>
                          {CHANNELS.map((c) => (
                            <option key={c.value} value={c.value}>
                              {c.label}
                            </option>
                          ))}
                        </Select>
                      </Field>
                      <Field label="Planned shoot days" hint="0 = no shoot needed">
                        <Input
                          type="number"
                          min={0}
                          max={365}
                          value={draft.plannedShootDays}
                          onChange={(e) => setDraft({ ...draft, plannedShootDays: e.target.value })}
                          placeholder="0"
                        />
                      </Field>
                      <Field
                        label="Shoot days"
                        hint="Auto-linked when a shoot's date falls inside this deliverable's window — tick or untick to take manual control."
                        className="lg:col-span-2"
                      >
                        {!shoots.length ? (
                          <p className="rounded-xl border border-dashed border-border px-3 py-2 text-meta text-muted-foreground">
                            No shoot days booked in this project yet.
                          </p>
                        ) : (
                          <div className="flex max-h-36 flex-col gap-0.5 overflow-y-auto rounded-xl border border-border/70 p-1.5">
                            {shoots.map((s) => {
                              const link = (d.shootLinks ?? []).find((l) => l.shoot.id === s.id);
                              const checked = draft.shootIds.includes(s.id);
                              return (
                                <label
                                  key={s.id}
                                  className={cn(
                                    "flex cursor-pointer items-center gap-2 rounded-lg px-1.5 py-1 text-meta hover:bg-muted/60",
                                    s.status === "CANCELLED" && "opacity-60"
                                  )}
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => {
                                      setShootTouched(true);
                                      setDraft({
                                        ...draft,
                                        shootIds: checked
                                          ? draft.shootIds.filter((id) => id !== s.id)
                                          : [...draft.shootIds, s.id],
                                      });
                                    }}
                                    className="size-3.5 accent-primary"
                                  />
                                  <span className="shrink-0 font-semibold tabular-nums">
                                    {formatDate(s.shootDate)}
                                    {s.endDate ? ` → ${formatDate(s.endDate)}` : ""}
                                  </span>
                                  <span className="min-w-0 flex-1 truncate text-muted-foreground">{s.title}</span>
                                  {s.status === "CANCELLED" && (
                                    <span className="shrink-0 rounded-full bg-rose-500/10 px-1.5 text-micro font-bold text-rose-500">
                                      cancelled
                                    </span>
                                  )}
                                  {link?.auto && (
                                    <span className="shrink-0 rounded-full bg-violet-500/10 px-1.5 text-micro font-bold text-violet-500">
                                      auto
                                    </span>
                                  )}
                                </label>
                              );
                            })}
                          </div>
                        )}
                      </Field>
                      <div className="grid grid-cols-3 gap-2">
                        <Field label="Start">
                          <Input
                            type="date"
                            value={draft.startDate}
                            onChange={(e) => setDraft({ ...draft, startDate: e.target.value })}
                          />
                        </Field>
                        <Field label="Due">
                          <Input
                            type="date"
                            value={draft.dueDate}
                            min={draft.startDate || undefined}
                            onChange={(e) => setDraft({ ...draft, dueDate: e.target.value })}
                          />
                        </Field>
                        <Field label="Goes live">
                          <Input
                            type="date"
                            value={draft.publishAt}
                            onChange={(e) => setDraft({ ...draft, publishAt: e.target.value })}
                          />
                        </Field>
                      </div>
                    </div>

                    <div className="mt-3 grid gap-3 lg:grid-cols-2">
                      <Field label="Type">
                        <ChipGroup
                          size="sm"
                          value={(draft.kind || "OTHER") as DeliverableKind}
                          onChange={(v) => {
                            const t = workTypes.find((w) => w.id === draft.workTypeId);
                            setDraft({
                              ...draft,
                              kind: v,
                              workTypeId: t && t.kind === v ? draft.workTypeId : "",
                            });
                          }}
                          options={KINDS}
                        />
                      </Field>
                      <label className="flex cursor-pointer items-center justify-between gap-3 self-end rounded-xl border border-border/70 bg-card px-3 py-2">
                        <span className="min-w-0 flex-1">
                          <span className="block text-body font-semibold leading-tight">Client-visible</span>
                          <span className="mt-0.5 block text-micro text-muted-foreground">
                            Shows in the client portal
                          </span>
                        </span>
                        <input
                          type="checkbox"
                          checked={draft.clientVisible}
                          onChange={(e) => setDraft({ ...draft, clientVisible: e.target.checked })}
                          className="size-4 accent-primary"
                        />
                      </label>
                    </div>

                    <Field label="Platforms" hint="Where the finished asset ships" className="mt-3">
                      <div className="flex flex-wrap gap-1.5">
                        {PLATFORMS.map((p) => {
                          const on = draft.platforms.includes(p);
                          return (
                            <button
                              key={p}
                              type="button"
                              onClick={() => togglePlatform(draft, p)}
                              className={cn(
                                "rounded-full border px-2 py-0.5 text-micro font-bold transition-colors",
                                on
                                  ? "border-primary/40 bg-primary/10 text-primary"
                                  : "border-border text-muted-foreground hover:text-foreground"
                              )}
                            >
                              {PLATFORM_LABEL[p]}
                            </button>
                          );
                        })}
                      </div>
                    </Field>

                    <Field label="Description" hint="Optional detail the client never needs to see" className="mt-3">
                      <Textarea
                        value={draft.description}
                        onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                        rows={2}
                        maxLength={2000}
                      />
                    </Field>

                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                      <p className="inline-flex items-center gap-1 text-micro text-muted-foreground">
                        <Link2 className="size-3" />
                        {tasks.length
                          ? `Linked to ${tasks.length} task${tasks.length === 1 ? "" : "s"} — completion updates this deliverable`
                          : "Not linked to a task yet — use “Assign as tasks”"}
                      </p>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setExpanded(null);
                            setDraft(null);
                            setShootTouched(false);
                          }}
                          className="rounded-lg px-2 py-1 text-meta font-bold text-muted-foreground transition-colors hover:bg-muted"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => saveDraft(d)}
                          disabled={savingId === d.id}
                          className="rounded-lg bg-brand-gradient px-2.5 py-1 text-meta font-bold text-white disabled:opacity-60"
                        >
                          {savingId === d.id ? "Saving…" : "Save"}
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <p className="flex items-start gap-2 rounded-xl border border-dashed border-border/70 bg-muted/20 px-3 py-2 text-micro text-muted-foreground">
        <ClipboardList className="mt-0.5 size-3.5 shrink-0" />
        <span>
          Deliverables are the commitments from the proposal. Work type + channel is what the
          production report groups by, and “goes live” is the date the client sees it. A completed
          task auto-marks its deliverable delivered, and a fixed shoot day is linked automatically
          when it falls inside the deliverable&apos;s window.
        </span>
      </p>

      <BulkDeliverablesModal
        open={bulkOpen}
        onClose={() => setBulkOpen(false)}
        projectId={projectId}
        campaigns={campaigns}
        workTypes={workTypes}
        onDone={(message) => {
          notify(message);
          onChanged();
        }}
      />

      <AssignTasksModal
        open={assignOpen}
        onClose={() => {
          setAssignOpen(false);
          setAssignCompleted(false);
          // Refresh only after the result panel is dismissed: reloading mid-flight
          // remounts the workspace pane and would close this sheet instantly.
          if (assignCompleted) onChanged();
          setSelected(new Set());
        }}
        projectId={projectId}
        deliverables={selectedDeliverables}
        employees={employees}
        onDone={(message) => {
          setAssignCompleted(true);
          notify(message);
        }}
      />

      <CampaignQuickCreate
        open={campaignOpen}
        onClose={() => setCampaignOpen(false)}
        clientId={clientId ?? ""}
        projectId={projectId}
        defaultStart={draft?.startDate || draft?.dueDate || undefined}
        defaultEnd={draft?.publishAt || draft?.dueDate || undefined}
        onCreated={(campaign) => {
          mutateCampaigns();
          setAddCampaign(campaign.id);
          if (draft) setDraft({ ...draft, campaignId: campaign.id });
          notify(`Campaign “${campaign.name}” created`);
        }}
      />

      <WorkTypesModal
        open={typesOpen}
        onClose={() => setTypesOpen(false)}
        onChanged={() => {
          mutateTypes();
          onChanged();
        }}
        notify={notify}
      />
    </div>
  );
}
