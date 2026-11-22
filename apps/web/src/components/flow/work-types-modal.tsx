"use client";

import { useMemo, useState } from "react";
import { Plus, Power } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { Btn } from "@/components/table";
import { Field, Input, Modal, Select } from "@/components/ui";
import { EmptyState, cn } from "@/components/shared";
import type { DeliverableChannel, DeliverableKind, DeliverableType } from "@/lib/types";
import { CHANNELS, CHANNEL_LABEL, KINDS } from "./deliverable-meta";

/**
 * The work-type catalog is editable on purpose: every agency names its work a
 * little differently ("podcast cut", "3D render", "UGC ad"), and a hard-coded
 * list would force a deploy for a word. Retiring a type hides it from the
 * picker without touching the deliverables that already use it.
 */
export function WorkTypesModal({
  open,
  onClose,
  onChanged,
  notify,
}: {
  open: boolean;
  onClose: () => void;
  onChanged: () => void;
  notify: (message: string) => void;
}) {
  const { data, mutate } = useApi<DeliverableType[]>("/flow/deliverable-types?includeInactive=1");
  const types = data ?? [];

  const [name, setName] = useState("");
  const [kind, setKind] = useState<DeliverableKind>("GRAPHIC");
  const [channel, setChannel] = useState<DeliverableChannel | "">("");
  const [shootDays, setShootDays] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const grouped = useMemo(() => {
    const out: Record<string, DeliverableType[]> = {};
    for (const t of types) {
      out[t.kind] ??= [];
      out[t.kind].push(t);
    }
    for (const list of Object.values(out)) {
      list.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
    }
    return out;
  }, [types]);

  const add = async () => {
    if (!name.trim()) return setErr("Name is required");
    setBusy(true);
    setErr(null);
    try {
      await apiFetch("/flow/deliverable-types", {
        method: "POST",
        body: JSON.stringify({
          name: name.trim(),
          kind,
          defaultChannel: channel || undefined,
          defaultShootDays: shootDays === "" ? undefined : Number(shootDays),
          sortOrder: 200,
        }),
      });
      setName("");
      setShootDays("");
      mutate();
      onChanged();
      notify("Work type added");
    } catch (e: any) {
      setErr(e?.message ?? "Could not add the work type");
    } finally {
      setBusy(false);
    }
  };

  const toggle = async (type: DeliverableType) => {
    try {
      await apiFetch(`/flow/deliverable-types/${type.id}`, {
        method: "PATCH",
        body: JSON.stringify({ isActive: !type.isActive }),
      });
      mutate();
      onChanged();
    } catch (e: any) {
      notify(e?.message ?? "Could not update the work type");
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Work types" size="lg">
      <div className="flex flex-col gap-4">
        <p className="text-body leading-relaxed text-muted-foreground">
          A work type is the second step after Graphic / Video — “Short-form video”, “Website hero”,
          “Podcast video”. Retired types stay on the deliverables that already use them but disappear
          from the picker.
        </p>

        <div className="grid gap-2 rounded-xl border border-border/60 p-3 sm:grid-cols-[1fr_auto_auto_auto_auto]">
          <Field label="New type">
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && add()}
              placeholder="e.g. Podcast video"
              maxLength={80}
            />
          </Field>
          <Field label="Family">
            <Select value={kind} onChange={(e) => setKind(e.target.value as DeliverableKind)}>
              {KINDS.map((k) => (
                <option key={k.value} value={k.value}>
                  {k.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Channel">
            <Select value={channel} onChange={(e) => setChannel(e.target.value as DeliverableChannel | "")}>
              <option value="">None</option>
              {CHANNELS.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Shoot days">
            <Input
              type="number"
              min={0}
              max={365}
              value={shootDays}
              onChange={(e) => setShootDays(e.target.value)}
              placeholder="0"
              className="!w-20"
            />
          </Field>
          <div className="flex items-end">
            <Btn variant="primary" onClick={add} className={busy ? "opacity-50" : ""}>
              <Plus className="size-3.5" /> Add
            </Btn>
          </div>
        </div>
        {err && <p className="text-body font-medium text-rose-500">{err}</p>}

        {!types.length ? (
          <EmptyState title="No work types yet" hint="Add the first one above." />
        ) : (
          <div className="flex flex-col gap-3">
            {KINDS.filter((k) => grouped[k.value]?.length).map((k) => (
              <div key={k.value}>
                <p className="mb-1 text-micro font-bold uppercase tracking-widest text-muted-foreground">
                  {k.label}
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {grouped[k.value].map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => toggle(t)}
                      title={
                        t.isActive
                          ? `Retire "${t.name}" — ${t._count?.deliverables ?? 0} deliverable(s) use it`
                          : `Reactivate "${t.name}"`
                      }
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-meta transition-colors",
                        t.isActive
                          ? "border-border bg-card text-foreground hover:border-primary/40"
                          : "border-dashed border-border text-muted-foreground/60 line-through"
                      )}
                    >
                      {t.name}
                      {t.defaultChannel && (
                        <span className="text-micro text-muted-foreground">
                          {CHANNEL_LABEL[t.defaultChannel]}
                        </span>
                      )}
                      {!t.isActive && <Power className="size-3 text-rose-400" />}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}
