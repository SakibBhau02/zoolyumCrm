"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import { Field, FormActions, Input, Modal } from "@/components/ui";

/**
 * Create a campaign without leaving the deliverable form.
 *
 * Campaigns normally live in Calendar, but the moment an agency plans work is
 * exactly when it names the push it belongs to. Requiring a trip to another
 * module there meant deliverables ended up with no campaign at all, which
 * hollowed out the campaign report.
 */
export function CampaignQuickCreate({
  open,
  onClose,
  clientId,
  projectId,
  defaultStart,
  defaultEnd,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  clientId: string;
  projectId?: string | null;
  defaultStart?: string;
  defaultEnd?: string;
  onCreated: (campaign: { id: string; name: string }) => void;
}) {
  const [name, setName] = useState("");
  const [objective, setObjective] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [budget, setBudget] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const today = new Date().toISOString().slice(0, 10);
    setName("");
    setObjective("");
    setStartDate(defaultStart || today);
    setEndDate(defaultEnd || defaultStart || today);
    setBudget("");
    setErr(null);
  }, [open, defaultStart, defaultEnd]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return setErr("Campaign name is required");
    if (!startDate || !endDate) return setErr("Start and end dates are required");
    if (endDate < startDate) return setErr("The end date must be on or after the start date");
    setBusy(true);
    setErr(null);
    try {
      const created = await apiFetch<{ id: string; name: string }>("/calendar/campaigns", {
        method: "POST",
        body: JSON.stringify({
          clientId,
          projectId: projectId || undefined,
          name: name.trim(),
          objective: objective.trim() || undefined,
          startDate,
          endDate,
          totalBudget: budget ? Number(budget) : undefined,
        }),
      });
      onCreated({ id: created.id, name: created.name });
      onClose();
    } catch (e2: any) {
      setErr(e2?.message ?? "Could not create the campaign");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="New campaign" size="md">
      <form onSubmit={save} className="flex flex-col gap-4">
        <p className="text-body leading-relaxed text-muted-foreground">
          A campaign groups the deliverables, shoots and posts of one push. It is created for this
          client and picked automatically once saved.
        </p>
        <Field label="Campaign name *">
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Ramadan 2027 — brand awareness"
            maxLength={120}
            autoFocus
          />
        </Field>
        <Field label="Objective" hint="Awareness / lead generation / launch…">
          <Input
            value={objective}
            onChange={(e) => setObjective(e.target.value)}
            placeholder="Awareness"
            maxLength={120}
          />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Start date *">
            <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </Field>
          <Field label="End date *">
            <Input
              type="date"
              value={endDate}
              min={startDate || undefined}
              onChange={(e) => setEndDate(e.target.value)}
            />
          </Field>
        </div>
        <Field label="Total budget" hint="Optional — BDT">
          <Input
            type="number"
            min={0}
            step="0.01"
            value={budget}
            onChange={(e) => setBudget(e.target.value)}
            placeholder="0.00"
          />
        </Field>
        {err && <p className="text-body font-medium text-rose-500">{err}</p>}
        <FormActions busy={busy} cancel={onClose} submitLabel="Create campaign" />
      </form>
    </Modal>
  );
}
