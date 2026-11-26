"use client";

import { useState } from "react";
import { FileText, History, Plus } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { Btn } from "@/components/table";
import { Field, Input, Modal, Select, Textarea } from "@/components/ui";
import { EmptyState, cn } from "@/components/shared";
import type { DeliverableCampaignRef, ProjectReport, ReportGrouping } from "@/lib/types";
import { ReportCard } from "./report-card";

const GROUPINGS: { value: ReportGrouping; label: string }[] = [
  { value: "CAMPAIGN", label: "Campaign" },
  { value: "WORK_TYPE", label: "Work type" },
  { value: "CHANNEL", label: "Channel" },
  { value: "KIND", label: "Family" },
  { value: "DATE", label: "Goes live" },
  { value: "OWNER", label: "Owner" },
  { value: "NONE", label: "Flat list" },
];

const monthBounds = () => {
  const now = new Date();
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0));
  return { start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10) };
};

const last30 = () => {
  const end = new Date();
  const start = new Date(end.getTime() - 30 * 86400000);
  return { start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10) };
};

export function ReportsTab({
  projectId,
  project,
  reports,
  campaigns,
  focusReportId,
  onChanged,
  notify,
}: {
  projectId: string;
  project: any;
  reports: ProjectReport[];
  campaigns: DeliverableCampaignRef[];
  focusReportId?: string | null;
  onChanged: () => void;
  notify: (message: string) => void;
}) {
  const currency = project?.currency ?? "BDT";
  const [genOpen, setGenOpen] = useState(false);
  const [genCampaign, setGenCampaign] = useState("");
  const [genGroupBy, setGenGroupBy] = useState<ReportGrouping>("CAMPAIGN");
  const [genStart, setGenStart] = useState(monthBounds().start);
  const [genEnd, setGenEnd] = useState(monthBounds().end);
  const [genPreset, setGenPreset] = useState<"month" | "30d" | "custom">("month");
  const [genNotes, setGenNotes] = useState("");
  const [genBusy, setGenBusy] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);

  const schedule = project?.reportMode === "AUTOMATIC" ? project?.reportFrequency ?? "30-days" : "MANUAL";

  const setSchedule = async (value: string) => {
    try {
      const body =
        value === "MANUAL"
          ? { reportMode: "MANUAL" }
          : { reportMode: "AUTOMATIC", reportFrequency: value };
      await apiFetch(`/flow/projects/${projectId}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      });
      notify(
        value === "MANUAL"
          ? "Reports are manual now"
          : `Reports will be generated every ${value.replace("-days", "")} days`
      );
      onChanged();
    } catch (e: any) {
      notify(e?.message ?? "Could not update the schedule");
    }
  };

  const applyPreset = (preset: "month" | "30d" | "custom") => {
    setGenPreset(preset);
    if (preset === "month") {
      const b = monthBounds();
      setGenStart(b.start);
      setGenEnd(b.end);
    } else if (preset === "30d") {
      const b = last30();
      setGenStart(b.start);
      setGenEnd(b.end);
    }
  };

  const generate = async () => {
    setGenError(null);
    setGenBusy(true);
    try {
      await apiFetch(`/flow/projects/${projectId}/reports/generate`, {
        method: "POST",
        body: JSON.stringify({
          periodStart: genStart,
          periodEnd: genEnd,
          campaignId: genCampaign || undefined,
          groupBy: genGroupBy,
          pmNotes: genNotes.trim() || undefined,
        }),
      });
      setGenOpen(false);
      setGenNotes("");
      notify("Report generated");
      onChanged();
    } catch (e: any) {
      setGenError(e?.message ?? "Could not generate the report");
    } finally {
      setGenBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border/60 p-3">
        <div className="min-w-0">
          <p className="text-meta font-bold">Progress reports</p>
          <p className="text-micro text-muted-foreground">
            Deliverables, shoots and billing snapshot Â· type + campaign breakdown
            {project?.reportMode === "AUTOMATIC" && project?.reportFrequency
              ? ` Â· auto ${project.reportFrequency}`
              : " Â· manual"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Btn variant="primary" onClick={() => setGenOpen(true)}>
            <Plus className="size-3.5" /> Generate report
          </Btn>
          <Select
            value={schedule}
            onChange={(e) => setSchedule(e.target.value)}
            className="!w-44 !py-1.5 text-meta"
            title="Report cadence"
          >
            <option value="MANUAL">Manual only</option>
            <option value="15-days">Auto Â· every 15 days</option>
            <option value="30-days">Auto Â· every 30 days</option>
          </Select>
        </div>
      </div>

      {!reports.length ? (
        <EmptyState
          title="No reports yet"
          hint="Generate a report â€” delivered and pending deliverables, the period's shoots and the billing snapshot are pulled automatically."
        />
      ) : (
        <div className="flex flex-col gap-2.5">
          {reports.map((r) => (
            <ReportCard
              key={r.id}
              report={r}
              currency={currency}
              project={project}
              onChanged={onChanged}
              notify={notify}
              anchored={focusReportId === r.id}
            />
          ))}
        </div>
      )}

      <Modal
        open={genOpen}
        onClose={() => setGenOpen(false)}
        closeOnBackdrop={!genBusy}
        size="lg"
        eyebrow="Report"
        icon={<History className="size-5" />}
        title="Generate a progress report"
        subtitle="A frozen snapshot â€” later edits never rewrite a report already sent."
        footer={
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setGenOpen(false)}
              className="rounded-xl border border-border px-4 py-2 text-body font-semibold text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={generate}
              disabled={genBusy}
              className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-body font-bold text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-60"
            >
              <FileText className="size-3.5" /> {genBusy ? "Generatingâ€¦" : "Generate"}
            </button>
          </div>
        }
      >
        <div className="flex flex-col gap-4">
          {genError && (
            <p className="rounded-xl border border-rose-500/25 bg-rose-500/10 px-3 py-2 text-meta text-rose-500">
              {genError}
            </p>
          )}

          <Field label="Period">
            <div className="flex flex-wrap gap-1.5">
              {[
                { value: "month", label: "This month" },
                { value: "30d", label: "Last 30 days" },
                { value: "custom", label: "Custom" },
              ].map((p) => (
                <button
                  key={p.value}
                  type="button"
                  onClick={() => applyPreset(p.value as any)}
                  className={cn(
                    "rounded-lg border px-2.5 py-1 text-meta font-semibold transition-colors",
                    genPreset === p.value
                      ? "border-primary/40 bg-primary/10 text-primary"
                      : "border-border text-muted-foreground hover:text-foreground"
                  )}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </Field>

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="From">
              <Input
                type="date"
                value={genStart}
                onChange={(e) => {
                  setGenStart(e.target.value);
                  setGenPreset("custom");
                }}
              />
            </Field>
            <Field label="To">
              <Input
                type="date"
                value={genEnd}
                min={genStart || undefined}
                onChange={(e) => {
                  setGenEnd(e.target.value);
                  setGenPreset("custom");
                }}
              />
            </Field>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Campaign" hint="Report only this campaign's work">
              <Select value={genCampaign} onChange={(e) => setGenCampaign(e.target.value)}>
                <option value="">Whole project</option>
                {campaigns.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Group sections by">
              <Select
                value={genGroupBy}
                onChange={(e) => setGenGroupBy(e.target.value as ReportGrouping)}
              >
                {GROUPINGS.map((g) => (
                  <option key={g.value} value={g.value}>
                    {g.label}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <Field label="PM notes" hint="Optional, client-facing">
            <Textarea
              value={genNotes}
              onChange={(e) => setGenNotes(e.target.value)}
              rows={3}
              maxLength={4000}
              placeholder="What moved, what is next, anything the client should know."
            />
          </Field>

          <p className="rounded-xl border border-dashed border-border/70 bg-muted/20 px-3 py-2 text-micro text-muted-foreground">
            The report freezes the deliverables, shoot call-sheets (crew + equipment) and billing at this
            moment. PDF export uses that snapshot, not the live project.
          </p>
        </div>
      </Modal>
    </div>
  );
}
