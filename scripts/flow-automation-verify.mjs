#!/usr/bin/env node
/**
 * Deliverable → task → shoot → report automation probe.
 *
 * Verifies the three promises the Flow module makes:
 *   1. finishing a deliverable's task marks the deliverable DELIVERED (and
 *      stamps the completion date the report reads);
 *   2. fixing a shoot date links the deliverables that window covers, and
 *      moving the date moves the link;
 *   3. a generated report carries task health and the shoot days behind every
 *      delivered item.
 *
 * Talks to a running API, creates one throwaway project and removes it.
 *
 *   npm run test:automation
 *   FLOW_QA_EMAIL=... FLOW_QA_PASSWORD=... API_URL=http://host:4000/api npm run test:automation
 */
const BASE = process.env.API_URL ?? "http://localhost:4000/api";
const EMAIL = process.env.FLOW_QA_EMAIL ?? "sakib@zoolyum.com";
const PASSWORD = process.env.FLOW_QA_PASSWORD ?? "zoolyum123";

let passed = 0;
let failed = 0;
const check = (name, ok, detail) => {
  if (ok) {
    passed++;
    console.log(`PASS  ${name}`);
  } else {
    failed++;
    console.log(
      `FAIL  ${name}${detail !== undefined ? `\n        ${JSON.stringify(detail).slice(0, 600)}` : ""}`
    );
  }
};

let token = "";
async function req(path, { method = "GET", body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(BASE + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: res.status, data };
}

const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const stamp = Date.now().toString(36);
const created = { projectId: null, shootIds: [], reportIds: [] };

const deliverableOf = (project, id) =>
  (project?.deliverables ?? []).find((d) => d.id === id) ?? null;

async function cleanup() {
  for (const shootId of created.shootIds) {
    await req(`/flow/shoots/${shootId}`, { method: "DELETE" }).catch(() => {});
  }
  for (const reportId of created.reportIds) {
    await req(`/flow/reports/${reportId}`, { method: "DELETE" }).catch(() => {});
  }
  if (created.projectId) {
    const detail = await req(`/flow/projects/${created.projectId}`).catch(() => null);
    // The delete guard refuses a project that still owns live tasks, so the
    // probe's own task has to go before the project.
    for (const task of detail?.data?.tasks ?? []) {
      await req(`/tasks/${task.id}`, { method: "DELETE" }).catch(() => {});
    }
    for (const shoot of detail?.data?.shoots ?? []) {
      await req(`/flow/shoots/${shoot.id}`, { method: "DELETE" }).catch(() => {});
    }
    for (const report of detail?.data?.reports ?? []) {
      await req(`/flow/reports/${report.id}`, { method: "DELETE" }).catch(() => {});
    }
    await req(`/flow/projects/${created.projectId}`, { method: "DELETE" }).catch(() => {});
  }
}

async function main() {
  // ── fixtures ─────────────────────────────────────────────────────────────
  const login = await req("/auth/login", { method: "POST", body: { email: EMAIL, password: PASSWORD } });
  token = login.data?.accessToken ?? "";
  check("owner login", login.status < 300 && !!token, login.data);
  if (!token) return;

  const projects = (await req("/flow/projects")).data ?? [];
  const baseProject = projects[0];
  check("fixture: a client exists", !!baseProject?.client?.id);
  if (!baseProject) return;

  const employees = (await req("/people/employees")).data ?? [];
  const employee = employees[0];
  check("fixture: an assignee exists", !!employee);
  if (!employee) return;

  const project = await req("/flow/projects", {
    method: "POST",
    body: {
      name: `QA-auto-${stamp}`,
      clientId: baseProject.client.id,
      amount: 1000,
      currency: "BDT",
      status: "ACTIVE",
      startDate: day(0),
    },
  });
  created.projectId = project.data?.id ?? null;
  check("project created", project.status < 300 && !!created.projectId, project.data);
  if (!created.projectId) return;

  // ── 1. a deliverable with a shoot window and planned days ────────────────
  const deliverable = await req(`/flow/projects/${created.projectId}/deliverables`, {
    method: "POST",
    body: {
      title: `QA reel ${stamp}`,
      kind: "VIDEO",
      topic: "Automation probe",
      startDate: day(4),
      dueDate: day(10),
      publishAt: day(13),
      plannedShootDays: 2,
    },
  });
  const deliverableId = deliverable.data?.id;
  check("deliverable created", deliverable.status === 201 && !!deliverableId, deliverable.data);
  if (!deliverableId) return;

  // ── 2. assigning a task opens the commitment ─────────────────────────────
  const assign = await req(`/flow/projects/${created.projectId}/deliverables/assign-tasks`, {
    method: "POST",
    body: { deliverableIds: [deliverableId], assigneeId: employee.id },
  });
  check("task assigned to deliverable", assign.data?.created === 1, assign.data);
  const taskId = assign.data?.results?.[0]?.taskId;
  check("task id returned", !!taskId, assign.data);
  if (!taskId) return;

  let detail = await req(`/flow/projects/${created.projectId}`);
  let found = deliverableOf(detail.data, deliverableId);
  check("fresh task leaves deliverable PENDING", found?.status === "PENDING", found?.status);

  // ── 3. TODO -> IN_PROGRESS -> REVIEW -> DONE drives the status ───────────
  for (const status of ["IN_PROGRESS", "REVIEW"]) {
    await req(`/tasks/${taskId}/status`, { method: "PATCH", body: { status } });
    detail = await req(`/flow/projects/${created.projectId}`);
    found = deliverableOf(detail.data, deliverableId);
    check(`${status} keeps deliverable IN_PROGRESS`, found?.status === "IN_PROGRESS", found?.status);
  }

  const beforeDone = Date.now();
  await req(`/tasks/${taskId}/status`, { method: "PATCH", body: { status: "DONE" } });
  detail = await req(`/flow/projects/${created.projectId}`);
  found = deliverableOf(detail.data, deliverableId);
  check("DONE marks the deliverable DELIVERED", found?.status === "DELIVERED", found?.status);
  check(
    "completion date is persisted",
    !!found?.completedAt && new Date(found.completedAt).getTime() >= beforeDone - 5000,
    found?.completedAt
  );

  // ── 4. fixing a shoot day auto-links the deliverable ─────────────────────
  const shoot = await req(`/flow/projects/${created.projectId}/shoots`, {
    method: "POST",
    body: { title: `QA shoot ${stamp}`, shootDate: day(7), durationType: "FULL_DAY" },
  });
  const shootId = shoot.data?.id;
  if (shootId) created.shootIds.push(shootId);
  check("shoot created without manual picks", shoot.status === 201 && !!shootId, shoot.data);
  check(
    "shoot auto-links the covered deliverable",
    (shoot.data?.deliverables ?? []).some((l) => l.deliverable?.id === deliverableId && l.auto === true),
    shoot.data?.deliverables
  );
  check(
    "deliverable now carries its shoot day",
    (shoot.data?.deliverables ?? []).length === 1
  );

  // ── 5. moving the shoot outside the window drops the auto link ───────────
  const moved = await req(`/flow/shoots/${shootId}`, {
    method: "PATCH",
    body: { shootDate: day(-10) },
  });
  check(
    "moving the shoot out of the window removes the auto link",
    (moved.data?.deliverables ?? []).length === 0,
    moved.data?.deliverables
  );

  const back = await req(`/flow/shoots/${shootId}`, {
    method: "PATCH",
    body: { shootDate: day(8) },
  });
  check(
    "moving it back re-links the deliverable",
    (back.data?.deliverables ?? []).some((l) => l.deliverable?.id === deliverableId),
    back.data?.deliverables
  );

  // ── 6. rescheduling the deliverable re-evaluates auto links ──────────────
  await req(`/flow/deliverables/${deliverableId}`, {
    method: "PATCH",
    body: { startDate: day(20), dueDate: day(25), publishAt: day(27) },
  });
  detail = await req(`/flow/projects/${created.projectId}`);
  found = deliverableOf(detail.data, deliverableId);
  check(
    "moving the deliverable window drops the stale shoot link",
    (found?.shootLinks ?? []).length === 0,
    found?.shootLinks
  );
  await req(`/flow/deliverables/${deliverableId}`, {
    method: "PATCH",
    body: { startDate: day(4), dueDate: day(10), publishAt: day(13) },
  });

  // ── 7. an explicit pick is manual and survives matcher runs ─────────────
  const manual = await req(`/flow/projects/${created.projectId}/shoots`, {
    method: "POST",
    body: {
      title: `QA manual ${stamp}`,
      shootDate: day(30), // outside every window
      deliverableIds: [deliverableId],
    },
  });
  if (manual.data?.id) created.shootIds.push(manual.data.id);
  check(
    "explicit pick is stored as manual",
    (manual.data?.deliverables ?? []).some((l) => l.deliverable?.id === deliverableId && l.auto === false),
    manual.data?.deliverables
  );
  const manualMoved = await req(`/flow/shoots/${manual.data?.id}`, {
    method: "PATCH",
    body: { shootDate: day(31) },
  });
  check(
    "rescheduling never removes a manual link",
    (manualMoved.data?.deliverables ?? []).length === 1,
    manualMoved.data?.deliverables
  );

  // ── 8. the report carries task health + shoot days ───────────────────────
  const report = await req(`/flow/projects/${created.projectId}/reports/generate`, {
    method: "POST",
    body: { periodStart: day(-15), periodEnd: day(40), groupBy: "CAMPAIGN" },
  });
  if (report.data?.id) created.reportIds.push(report.data.id);
  check("report generated", report.status === 201 && !!report.data?.id, report.data);

  const summary = report.data?.summary;
  const completedItem = (report.data?.completed ?? []).find((i) => i.deliverableId === deliverableId);
  check("report counts the finished task", summary?.tasks?.done === 1 && summary?.tasks?.total === 1, summary?.tasks);
  check("report shows DONE in the status split", summary?.tasks?.byStatus?.DONE === 1, summary?.tasks?.byStatus);
  check("delivered item is in the report", !!completedItem, report.data?.completed);
  check("delivered item carries its shoot days", (completedItem?.shootDays ?? 0) >= 1, completedItem);
  check(
    "delivered item names the shoot date",
    (completedItem?.shoots ?? []).some((s) => s.date === day(8)),
    completedItem?.shoots
  );
  check(
    "shoot summary counts covered deliverables",
    (summary?.shoots?.deliverablesCovered ?? 0) >= 1,
    summary?.shoots
  );

  // ── 9. reopening reopens the reportable status ───────────────────────────
  await req(`/tasks/${taskId}/status`, { method: "PATCH", body: { status: "IN_PROGRESS" } });
  detail = await req(`/flow/projects/${created.projectId}`);
  found = deliverableOf(detail.data, deliverableId);
  check("reopening the task reopens the deliverable", found?.status === "IN_PROGRESS", found?.status);
  check("reopening clears the completion stamp", !found?.completedAt, found?.completedAt);

  const report2 = await req(`/flow/projects/${created.projectId}/reports/generate`, {
    method: "POST",
    body: { periodStart: day(-15), periodEnd: day(40), groupBy: "CAMPAIGN" },
  });
  if (report2.data?.id) created.reportIds.push(report2.data.id);
  const pendingItem = (report2.data?.pending ?? []).find((i) => i.deliverableId === deliverableId);
  check(
    "new report lists the open deliverable as pending",
    !!pendingItem && pendingItem.status === "IN_PROGRESS",
    report2.data?.pending
  );
  check(
    "new report no longer announces it as delivered",
    !(report2.data?.completed ?? []).some((i) => i.deliverableId === deliverableId),
    report2.data?.completed
  );
}

main()
  .catch((e) => {
    failed++;
    console.error(`FAIL  probe crashed: ${e?.stack ?? e}`);
  })
  .finally(async () => {
    await cleanup();
    console.log(`\n${passed} passed, ${failed} failed`);
    process.exit(failed ? 1 : 0);
  });
