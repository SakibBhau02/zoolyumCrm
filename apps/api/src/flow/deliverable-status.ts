import type { PrismaService } from "../prisma/prisma.service";

/**
 * Deliverable status is derived from its linked tasks.
 *
 * A deliverable is the promise; the linked tasks are the work. Once a
 * deliverable owns at least one task the task board is the source of truth:
 *
 * - all tasks DONE            -> DELIVERED, completion stamped
 * - any task started/reviewed -> IN_PROGRESS
 * - everything still TODO     -> PENDING
 *
 * A deliverable without tasks keeps whatever status a PM set by hand. This is
 * the same rule the project detail view and the report snapshot use, so the
 * three screens can never disagree.
 */
export type DeliverableStatusValue = "PENDING" | "IN_PROGRESS" | "DELIVERED";

export type DeliverableTaskState = {
  status: string;
  completedAt?: Date | string | null;
};

export type DerivedDeliverableStatus = {
  status: DeliverableStatusValue;
  /** Only set when the deliverable has just become DELIVERED. */
  completedAt: Date | null;
  /** Why the status came out this way — useful in audits and tests. */
  source: "manual" | "all-tasks-done" | "work-started" | "not-started";
};

const DONE = "DONE";
const ACTIVE = new Set(["IN_PROGRESS", "REVIEW"]);

const asDate = (value: Date | string | null | undefined): Date | null => {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
};

export function deriveDeliverableStatus(
  tasks: DeliverableTaskState[],
  manualStatus: string | null | undefined,
  existingCompletedAt?: Date | string | null
): DerivedDeliverableStatus {
  if (!tasks.length) {
    return {
      status: (manualStatus as DeliverableStatusValue) ?? "PENDING",
      completedAt: null,
      source: "manual",
    };
  }

  const done = tasks.filter((t) => t.status === DONE).length;
  if (done === tasks.length) {
    const stamps = tasks.map((t) => asDate(t.completedAt)).filter((d): d is Date => !!d);
    // The latest task is when the deliverable actually finished. Legacy rows
    // finished before completion stamps existed, so fall back to the stored
    // deliverable stamp and only then to "now".
    const latest = stamps.length ? new Date(Math.max(...stamps.map((d) => d.getTime()))) : null;
    return {
      status: "DELIVERED",
      completedAt: latest ?? asDate(existingCompletedAt) ?? new Date(),
      source: "all-tasks-done",
    };
  }

  const started = done > 0 || tasks.some((t) => ACTIVE.has(t.status));
  return {
    status: started ? "IN_PROGRESS" : "PENDING",
    completedAt: null,
    source: started ? "work-started" : "not-started",
  };
}

/** True when the persisted row already matches what the tasks say. */
export function isDeliveryInSync(
  row: { status: string; completedAt: Date | null },
  next: DerivedDeliverableStatus
): boolean {
  if (row.status !== next.status) return false;
  if (next.status !== "DELIVERED") return row.completedAt === null;
  // Keep an existing stamp: re-saving a delivered item must not move its date.
  return row.completedAt !== null;
}

/**
 * Persist the task-derived status on one deliverable. Idempotent and cheap:
 * called after every task transition and every deliverable edit.
 */
export async function syncDeliverableStatus(
  prisma: PrismaService,
  deliverableId: string | null | undefined
): Promise<void> {
  if (!deliverableId) return;
  const row = await prisma.projectDeliverable.findUnique({
    where: { id: deliverableId },
    select: {
      status: true,
      completedAt: true,
      tasks: {
        where: { archivedAt: null },
        select: { status: true, completedAt: true },
      },
    },
  });
  if (!row || !row.tasks.length) return;

  const next = deriveDeliverableStatus(row.tasks, row.status, row.completedAt);
  if (isDeliveryInSync(row, next)) return;

  await prisma.projectDeliverable.update({
    where: { id: deliverableId },
    data: {
      status: next.status,
      completedAt: next.status === "DELIVERED" ? next.completedAt : null,
    },
  });
}
