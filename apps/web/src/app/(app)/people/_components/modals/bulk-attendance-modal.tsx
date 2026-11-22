"use client";

import { useEffect, useMemo, useState } from "react";
import { CalendarCheck2 } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { Field, FormError, Input, Modal, Select } from "@/components/ui";
import { todayLocal } from "../constants";

type Row = { status: string; checkIn: string; checkOut: string; included: boolean };

const STATUS_OPTIONS = [
  { value: "PRESENT", label: "Present" },
  { value: "LATE", label: "Late" },
  { value: "HALF_DAY", label: "Half day" },
  { value: "WFH", label: "Work from home" },
  { value: "ABSENT", label: "Absent" },
];

/**
 * Whole-day attendance grid.
 *
 * The single "Record" form is right for one correction; this is for the day the
 * fingerprint device is down, or the morning after a public holiday. Every row
 * is still a normal attendance record, and changes to an existing row land in
 * the correction log with a reason.
 */
export function BulkAttendanceModal({
  open,
  onClose,
  employees,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  employees: { id: string; name: string; roleTitle?: string | null; employmentStatus?: string }[];
  onSaved: (result: { date: string; created: number; updated: number; skipped: number }) => void;
}) {
  const [date, setDate] = useState(todayLocal());
  const [rows, setRows] = useState<Record<string, Row>>({});
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const active = useMemo(
    () => employees.filter((e) => !e.employmentStatus || e.employmentStatus === "ACTIVE"),
    [employees]
  );

  useEffect(() => {
    if (!open) return;
    setDate(todayLocal());
    setReason("");
    setError(null);
    setRows(
      Object.fromEntries(
        active.map((e) => [e.id, { status: "PRESENT", checkIn: "", checkOut: "", included: false }])
      )
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const patch = (id: string, next: Partial<Row>) =>
    setRows((prev) => ({ ...prev, [id]: { ...prev[id], ...next } }));

  const selectAllPresent = () =>
    setRows((prev) =>
      Object.fromEntries(
        Object.entries(prev).map(([id, row]) => [id, { ...row, included: true, status: "PRESENT" }])
      )
    );

  const clearAll = () =>
    setRows((prev) =>
      Object.fromEntries(Object.entries(prev).map(([id, row]) => [id, { ...row, included: false }]))
    );

  const includedCount = Object.values(rows).filter((r) => r.included).length;

  const save = async () => {
    setError(null);
    const entries = Object.entries(rows)
      .filter(([, row]) => row.included)
      .map(([employeeId, row]) => ({
        employeeId,
        status: row.status,
        checkIn: row.checkIn || undefined,
        checkOut: row.checkOut || undefined,
      }));
    if (!entries.length) return setError("Tick at least one person");
    const bad = entries.find((e) => e.checkIn && e.checkOut && e.checkOut <= e.checkIn);
    if (bad) return setError("Check-out must be after check-in for every row that has both times");

    setBusy(true);
    try {
      const result = await apiFetch<{ date: string; created: number; updated: number; skipped: number }>(
        "/people/attendance/bulk",
        {
          method: "POST",
          body: JSON.stringify({ date, entries, reason: reason.trim() || undefined }),
        }
      );
      onSaved(result);
      onClose();
    } catch (e: any) {
      setError(e?.message ?? "Could not save the day");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      closeOnBackdrop={!busy}
      size="lg"
      eyebrow="Day grid"
      icon={<CalendarCheck2 className="size-5" />}
      title="Mark attendance for a day"
      subtitle="Tick the people you want to record, then set each status. Existing rows are corrected and logged, not overwritten silently."
      footer={
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-meta text-muted-foreground">
            {includedCount} of {active.length} selected
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-border px-4 py-2 text-body font-semibold text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={save}
              disabled={busy || includedCount === 0}
              className="rounded-xl bg-primary px-4 py-2 text-body font-bold text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-60"
            >
              {busy ? "Saving…" : `Save ${includedCount}`}
            </button>
          </div>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        <FormError>{error}</FormError>

        <div className="grid gap-3 sm:grid-cols-[160px_1fr_auto]">
          <Field label="Date">
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <Field label="Reason" hint="Saved against every corrected row">
            <Input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. device offline this morning"
              maxLength={200}
            />
          </Field>
          <div className="flex items-end gap-1.5">
            <button
              type="button"
              onClick={selectAllPresent}
              className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-meta font-bold text-emerald-600 transition-colors hover:bg-emerald-500/20 dark:text-emerald-400"
            >
              All present
            </button>
            <button
              type="button"
              onClick={clearAll}
              className="rounded-xl border border-border px-3 py-2 text-meta font-bold text-muted-foreground transition-colors hover:bg-muted"
            >
              Clear
            </button>
          </div>
        </div>

        <div className="max-h-[45vh] overflow-y-auto rounded-xl border border-border/70">
          <table className="w-full text-meta">
            <thead className="sticky top-0 bg-card">
              <tr className="border-b border-border text-left text-micro uppercase tracking-wide text-muted-foreground">
                <th className="px-2 py-1.5"> </th>
                <th className="px-2 py-1.5">Employee</th>
                <th className="px-2 py-1.5">Status</th>
                <th className="px-2 py-1.5">In</th>
                <th className="px-2 py-1.5">Out</th>
              </tr>
            </thead>
            <tbody>
              {active.map((e) => {
                const row = rows[e.id] ?? { status: "PRESENT", checkIn: "", checkOut: "", included: false };
                return (
                  <tr key={e.id} className="border-b border-border/50 last:border-0">
                    <td className="px-2 py-1">
                      <input
                        type="checkbox"
                        checked={row.included}
                        onChange={(ev) => patch(e.id, { included: ev.target.checked })}
                        className="size-3.5 accent-primary"
                        aria-label={`Include ${e.name}`}
                      />
                    </td>
                    <td className="px-2 py-1">
                      <p className="font-medium">{e.name}</p>
                      {e.roleTitle && <p className="text-micro text-muted-foreground">{e.roleTitle}</p>}
                    </td>
                    <td className="px-2 py-1">
                      <Select
                        value={row.status}
                        onChange={(ev) => patch(e.id, { status: ev.target.value, included: true })}
                        className="!py-1 text-meta"
                      >
                        {STATUS_OPTIONS.map((s) => (
                          <option key={s.value} value={s.value}>
                            {s.label}
                          </option>
                        ))}
                      </Select>
                    </td>
                    <td className="px-2 py-1">
                      <Input
                        type="time"
                        value={row.checkIn}
                        onChange={(ev) => patch(e.id, { checkIn: ev.target.value })}
                        className="!py-1 text-meta"
                      />
                    </td>
                    <td className="px-2 py-1">
                      <Input
                        type="time"
                        value={row.checkOut}
                        onChange={(ev) => patch(e.id, { checkOut: ev.target.value })}
                        className="!py-1 text-meta"
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <p className="rounded-xl border border-dashed border-border/70 bg-muted/20 px-3 py-2 text-micro text-muted-foreground">
          Leave the times empty when there was no punch — the status alone is enough (leave, holiday,
          device outage). A row nobody touches is left exactly as it was.
        </p>
      </div>
    </Modal>
  );
}
