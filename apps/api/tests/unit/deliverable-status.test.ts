import { test } from "node:test";
import assert from "node:assert/strict";
import {
  deriveDeliverableStatus,
  isDeliveryInSync,
} from "../../src/flow/deliverable-status";

/**
 * Deliverable status is promise-vs-work: the linked tasks own the status once
 * they exist. These guards keep the task board, the project page and the report
 * snapshot from disagreeing.
 */

test("a deliverable with no tasks keeps the manually set status", () => {
  const out = deriveDeliverableStatus([], "IN_PROGRESS");
  assert.equal(out.status, "IN_PROGRESS");
  assert.equal(out.completedAt, null);
  assert.equal(out.source, "manual");
});

test("all tasks done -> DELIVERED, stamped with the latest task completion", () => {
  const out = deriveDeliverableStatus(
    [
      { status: "DONE", completedAt: "2026-11-10T09:00:00.000Z" },
      { status: "DONE", completedAt: "2026-11-12T17:30:00.000Z" },
    ],
    "PENDING"
  );
  assert.equal(out.status, "DELIVERED");
  assert.equal(out.completedAt?.toISOString(), "2026-11-12T17:30:00.000Z");
  assert.equal(out.source, "all-tasks-done");
});

test("legacy DONE rows without stamps fall back to the stored completion date", () => {
  const out = deriveDeliverableStatus(
    [{ status: "DONE", completedAt: null }],
    "DELIVERED",
    "2026-11-01T00:00:00.000Z"
  );
  assert.equal(out.status, "DELIVERED");
  assert.equal(out.completedAt?.toISOString(), "2026-11-01T00:00:00.000Z");
});

test("a review task keeps the deliverable in progress, not delivered", () => {
  const out = deriveDeliverableStatus(
    [
      { status: "DONE", completedAt: "2026-11-10T09:00:00.000Z" },
      { status: "REVIEW", completedAt: null },
    ],
    "DELIVERED"
  );
  assert.equal(out.status, "IN_PROGRESS");
  assert.equal(out.completedAt, null);
  assert.equal(out.source, "work-started");
});

test("all queued tasks -> PENDING and clears a stale completion stamp", () => {
  const out = deriveDeliverableStatus(
    [{ status: "TODO", completedAt: null }],
    "DELIVERED",
    "2026-11-01T00:00:00.000Z"
  );
  assert.equal(out.status, "PENDING");
  assert.equal(out.completedAt, null);
  assert.equal(out.source, "not-started");
});

test("sync comparison never moves an existing delivered date", () => {
  const row = { status: "DELIVERED", completedAt: new Date("2026-11-01T00:00:00.000Z") };
  const next = deriveDeliverableStatus(
    [{ status: "DONE", completedAt: "2026-11-05T00:00:00.000Z" }],
    "DELIVERED"
  );
  assert.equal(isDeliveryInSync(row, next), true);
  assert.equal(
    isDeliveryInSync({ status: "PENDING", completedAt: null }, next),
    false
  );
});
