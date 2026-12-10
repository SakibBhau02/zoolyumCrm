# Zoolyum OS

**The operating system for a creative agency** — CRM, client accounts, project delivery, tasks, HR & payroll, finance with double-entry accounting, analytics, a shared calendar, and a client portal — all in one Next.js + NestJS monorepo, running on PostgreSQL.

[![CI](https://github.com/SakibBhau02/zoolyumCrm/actions/workflows/ci.yml/badge.svg)](https://github.com/SakibBhau02/zoolyumCrm/actions/workflows/ci.yml)
![Next.js](https://img.shields.io/badge/Next.js-16-black)
![NestJS](https://img.shields.io/badge/NestJS-11-e0234e)
![Prisma](https://img.shields.io/badge/Prisma-6-2d3748)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-336791)

---

## Table of contents

- [Why this exists](#why-this-exists)
- [Module map](#module-map)
- [Feature tour](#feature-tour)
- [Architecture](#architecture)
- [Tech stack](#tech-stack)
- [Repository layout](#repository-layout)
- [Quick start](#quick-start)
- [Environment variables](#environment-variables)
- [Scripts reference](#scripts-reference)
- [Database](#database)
- [Authentication & permissions](#authentication--permissions)
- [Documents & the PDF engine](#documents--the-pdf-engine)
- [Notifications & integrations](#notifications--integrations)
- [Backups & restore](#backups--restore)
- [Deployment](#deployment)
- [Testing & CI](#testing--ci)
- [Troubleshooting](#troubleshooting)
- [Conventions](#conventions)
- [Documentation index](#documentation-index)

---

## Why this exists

An agency runs on nine tools that never talk to each other: a spreadsheet CRM, a project tracker, a task board, a leave register, a payroll sheet, an invoice template, an analytics tab, a calendar, and a shared Drive folder. Every hand-off between them is a copy-paste and a place for numbers to drift.

Zoolyum OS keeps **one record per thing**. A lead becomes a client; the client gets projects; projects produce deliverables, shoots and reports; work produces invoices; invoices produce payments; payments land in the ledger; the ledger feeds the dashboard, the calendar, and the client's own portal. Nothing is re-typed, and the same number is never different on two screens.

It is built for a small, opinionated agency (5–50 people) in Bangladesh: **BDT-first formatting (lakh/crore), ৳ everywhere, Bengali text support in every document, Mushak VAT registers, and fingerprint attendance from ZKTeco devices.**

---

## Module map

| Module | Route | API module | What it owns |
| --- | --- | --- | --- |
| **Dashboard** | `/dashboard` | `dashboard` | Cross-module overview: pipeline forecast, cash position, project risk, today's work |
| **Pulse** | `/pulse` | `pulse` | Leads, sources, verticals, scoring, pipeline stages, proposals, lost reasons |
| **Accounts** | `/accounts` | `accounts` | Clients, health scoring, churn watchlist, renewals, billing cycles |
| **Flow** | `/flow` | `flow` | Projects, proposals, deliverables, shoots, milestones, files, progress reports |
| **Tasks** | `/tasks` | `tasks` | Task board, dependencies, time logs, My Day, client-visible flags |
| **People** | `/people` | `people` | Directory, attendance, leave, utilization, payroll, payslips |
| **Capital** | `/capital` | `capital` | Invoices, payments, expenses, statements, ledger, VAT, budgets, dollar desk |
| **Insight** | `/insight` | `insight` | Metric snapshots, correlations, weekly digests, saved reports |
| **Calendar** | `/calendar` | `calendar` | Unified timeline + monthly/weekly plans, lock, share link, PDF/CSV |
| **Portal** | `/portal` | `portal` | Client-facing workspace: reports, approvals, comments, invoices |
| **Control** | `/control` | `control` | Roles & permissions, branding, integrations, audit log, security policy |

Public (no login) surfaces:

| Route | Purpose |
| --- | --- |
| `/login`, `/portal-login` | Staff login (password, fingerprint) and client login |
| `/p/inv/:token` | Shared invoice — view, print, download PDF |
| `/share/calendar/:token` | Shared plan — view, download PDF |
| `/portal-client` | Client portal shell |

---

## Feature tour

### Dashboard
- Decision-first layout: cash position, receivable/payable pressure, pipeline forecast, project risk, attendance and utilization, revenue trend.
- "Today's work" — the user's tasks, meetings and shoots in one list.
- Notification centre with per-user read state and preferences.
- Every number is aggregated from the owning module through `/api/dashboard/overview` — no duplicated queries in the browser.

### Pulse (CRM)
- Lead capture with source, vertical, budget, owner and stage.
- Deterministic scoring (fit + intent + value) so a rep can explain a score, not guess at it.
- Pipeline with weighted forecast probabilities (10 / 25 / 50 / 75 %) and stage aging.
- Proposals, meetings, notes, attachments, lost reasons and conversion into an Accounts client in one action.

### Accounts (clients)
- Health score (GREEN / YELLOW / RED) from explicit drivers: payment behaviour, delivery slippage, sentiment, activity.
- Churn watchlist, renewal calendar, billing cycle, account owner, contracts and documents.
- Client 360: projects, invoices, tickets, comments and portal activity in one panel.

### Flow (projects)
- Project workspace: overview, proposal, deliverables, shoots, tasks, milestones, files, finance, reports, discussion, docs & links.
- Deliverable intelligence — statuses, auto-linking to tasks/shoots, progress rollups.
- Shoot days (crew, equipment, half/full day) feeding project reporting.
- Frozen progress reports: a generated report is a snapshot; later edits never rewrite history.
- Templates, health status and risk scoring shared with the scoring engine.

### Tasks
- Board / list views, priorities, dependencies, estimates, labels and categories with sub-categories.
- Time logs and "My Day"; client-visible flag for anything that should surface in the portal.
- Bulk actions, saved views and per-user filters.

### People (HRM)
- Directory with photos, employment type, department, role, cost rate and reporting line.
- Attendance: manual, bulk, and **ZKTeco iClock** device push; late ladder, half-day cutoff, workday overrides.
- Leave: policies, balances, requests, approvals, calendar integration.
- Utilization: 4-week logs per employee, billable vs non-billable.
- Payroll: monthly runs, per-employee breakdown (late/half-day/absent/unpaid leave deductions), **payslip PDF**, cost rates for profitability.

### Capital (finance)
Invoicing and collections:
- Invoices (retainer / project / pass-through / advance), line items, discounts, tax, shipping, FX rate.
- Payments (partial, multiple methods), aging, dunning reminders, credit notes and refunds.
- Public share links with QR, per-invoice signer snapshot, branded PDF + receipt PDF.

Accounting controls:
- Fiscal periods with close/lock, manual journal entries, trial balance.
- Chart of accounts (42 GL accounts seeded), P&L, balance sheet, cash flow.
- Fixed assets with monthly depreciation, deferred revenue recognition, bad-debt provisioning from AR ageing.
- VAT registers (Mushak 6.3 / 9.1), withholding, FX revaluation, realised FX on settlement.
- Bank statement import (OFX/CSV) + reconciliation, invoice approval workflow, client credit limits.
- Budgets with enforcement, petty cash, retention release, auditor CSV export pack.

Treasury & reporting:
- DSO / DPO / CCC dashboard, 13-week cash forecast, profitability vs project budgets.
- Vendor liabilities (accounts payable for commitments), expense approvals (billable vs absorbed).
- **Dollar Desk** — client FX sales with rate, spread and settlement.
- Business report PDFs (monthly, six-month, full) and statement PDFs.

### Insight
- Metric snapshots with an 8-month trend, correlation insights (dismissible), weekly digests.
- Saved report definitions and a shared report runner.

### Calendar
- One timeline for tasks, content posts, meetings, milestones, deliverables, ad flights and invoices.
- Month / week / day / timeline / grid views, client-wise filters, drag-and-drop rescheduling.
- Monthly and weekly **plans**: generate a draft from live data, lock it, publish to the client, compare plan vs actual.
- Plan exports: **PDF**, CSV, iCal, and a public share link.

### Portal (client-facing)
- Client users scoped to their own account only; magic-link and password login.
- Deliverable approvals, comment threads with sentiment, activity feed, billing summary.
- Report and invoice downloads (same PDF engine as staff — identical typography).
- Hardened: token scoping, rate limits, no cross-client leakage, portal-specific audit trail.

### Control (admin)
- RBAC: 6 seeded roles and a per-module permission matrix (view / create / edit / delete / approve).
- Branding: app name, logo (light/dark), signature, accent colour, address, terms, invoice prefix.
- Security policy (password rules, lockout), audit log, notification + email templates.
- Telegram bot configuration (token, webhook/polling, group, staff reach, link codes, send log).

---

## Architecture

```
                        ┌──────────────────────────────────────────┐
   Browser (staff)  ───▶│  apps/web — Next.js 16 App Router :3000  │
   Browser (client) ───▶│  React 19 · Tailwind v4 · React Query 5  │
                        │  PDF engine (jsPDF) runs client-side     │
                        └───────────────┬──────────────────────────┘
                                        │ fetch  /api/*  (NEXT_PUBLIC_API_URL)
                                        ▼
                        ┌──────────────────────────────────────────┐
                        │  apps/api — NestJS 11 :4000 (prefix /api)│
                        │  Guards → RBAC → Validation → Services   │
                        │  Prisma 6 · JWT · bcrypt · sharp         │
                        └───────┬───────────────────────┬──────────┘
                                │                       │
                     ┌──────────▼─────────┐   ┌─────────▼──────────┐
                     │ PostgreSQL 16      │   │ Redis 7            │
                     │ :5544 (docker)     │   │ :6380 (cache/rate) │
                     └────────────────────┘   └────────────────────┘
```

**Request lifecycle (API).** `main.ts` → CORS allow-list (`CORS_ORIGINS`) + `compression` → global `ValidationPipe` (class-validator DTOs, `whitelist`, transform) → `JwtAuthGuard` → permissions guard (module + action from the role matrix) → controller → service → Prisma. Errors are shaped by a global exception filter; every mutating finance action also writes an audit row.

**Money.** All amounts are stored as `Decimal`; the API converts to numbers only at the response boundary. BDT conversion uses the invoice's `exchangeRate` with a safe `1` fallback. Unit tests pin these rules (`apps/api/tests/unit/finance-kernel.test.ts`).

**Files.** Uploads live in `apps/api/uploads/` (gitignored) and are served through signed URLs (`FILE_URL_SECRET`, deliberately separate from `JWT_SECRET`, so rotating sessions does not invalidate shared links). Images are normalised with `sharp`.

**Caching.** `cache` module wraps `ioredis` for hot read paths (dashboard aggregates, public branding) with explicit invalidation on writes.

**Dates.** Business days are handled as `YYYY-MM-DD` day keys in Asia/Dhaka with strict parsing (`strict-date`), so a "1 Nov" invoice does not shift a day on a UTC server.

---

## Tech stack

| Layer | Choice |
| --- | --- |
| Frontend | Next.js 16.4 (App Router, RSC), React 19, TypeScript 5 |
| Styling | Tailwind CSS v4, custom design tokens, dark mode, glass surfaces |
| Charts / motion | Recharts 3, Framer Motion 12 |
| Data fetching | TanStack Query 5 |
| Icons / fonts | lucide-react; Inter, Outfit, Noto Sans Bengali, Geist Mono via `next/font` |
| Documents | jsPDF 4.2.1, qrcode, embedded Inter + Hind Siliguri TTFs |
| Backend | NestJS 11, class-validator, Passport-style JWT guard, `@nestjs/schedule` |
| ORM / DB | Prisma 6 · PostgreSQL 16 |
| Cache | Redis 7 (`ioredis`) |
| Auth | JWT (bcryptjs hashes), WebAuthn fingerprint login, ZKTeco iClock device key |
| Files | multer + sharp, signed URLs |
| Tooling | npm workspaces, tsx, Playwright, GitHub Actions |

---

## Repository layout

```
zoolyumCrm/
├─ apps/
│  ├─ api/                        NestJS API
│  │  ├─ prisma/
│  │  │  ├─ schema.prisma         143 models
│  │  │  ├─ migrations/           75 migrations
│  │  │  ├─ seed.ts               demo data (dev only)
│  │  │  └─ bootstrap.ts          production reference data + owner
│  │  ├─ src/
│  │  │  ├─ accounts/ auth/ cache/ calendar/ capital/ common/ control/
│  │  │  ├─ dashboard/ flow/ health/ insight/ media/ notifications/
│  │  │  ├─ people/ portal/ prisma/ pulse/ scoring/ search/ tasks/
│  │  │  └─ telegram/ users/ whatsapp/
│  │  ├─ tests/unit/              node:test unit suites
│  │  └─ scripts/finance-check.mjs
│  └─ web/                        Next.js app
│     ├─ public/
│     │  ├─ brand/                logo artwork
│     │  └─ fonts/                Inter-*.ttf, HindSiliguri-*.ttf (PDF)
│     ├─ e2e/                     Playwright specs
│     └─ src/
│        ├─ app/
│        │  ├─ (app)/             authenticated shell: dashboard, pulse, accounts,
│        │  │                      flow, tasks, people, capital, insight,
│        │  │                      calendar, portal, control, notifications
│        │  ├─ p/inv/[token]/     public invoice
│        │  ├─ share/calendar/    public plan
│        │  ├─ portal-client/     client portal
│        │  └─ login, portal-login
│        ├─ components/           calendar, dashboard, flow, media, people, pulse, tasks
│        └─ lib/                  api client, branding, format, PDF builders
├─ docs/                          PRD, design system, module specs, QA reports
├─ scripts/                       setup, dev, backup, restore, smoke, QA harnesses
├─ qa/                            local QA scratch (gitignored)
├─ docker-compose.yml             postgres, redis, api, web, backup
└─ package.json                   npm workspaces + task runner
```

---

## Quick start

### Prerequisites

| Tool | Version | Notes |
| --- | --- | --- |
| Node.js | 20.9+ (24 LTS tested) | `node -v` |
| npm | 10+ | ships with Node |
| Docker Desktop | any recent | runs Postgres + Redis; **must be open** while you work |
| Git | any | |

### Install

```bash
git clone https://github.com/SakibBhau02/zoolyumCrm.git zoolyumCrm
cd zoolyumCrm
npm install          # root + both workspaces
npm run setup        # env files, database, migrations (+ demo data only if DB is empty)
npm run dev          # API :4000 + web :3000
```

Open **http://localhost:3000**.

| Service | URL |
| --- | --- |
| Web | http://localhost:3000 |
| API | http://localhost:4000/api |
| API liveness | http://localhost:4000/api/health |
| API readiness (DB + Redis) | http://localhost:4000/api/health/ready |

### What `npm run setup` does

1. Creates `apps/api/.env` from the example, generating strong `JWT_SECRET` / `FILE_URL_SECRET` (never overwrites an existing file).
2. Creates the root `.env` that `docker compose` interpolates.
3. Starts Postgres (`:5544`) and Redis (`:6380`).
4. Waits until the database accepts connections.
5. Runs `prisma generate` + `prisma migrate deploy` (all migrations, no data loss).
6. Seeds demo data **only when the database has no users** — the seed truncates business tables, so it never runs over existing data.

Flags:

```bash
npm run setup -- --no-docker   # Postgres already running elsewhere (edit DATABASE_URL first)
npm run setup -- --no-seed     # empty database, no demo data
npm run setup -- --seed        # force the demo seed even if users exist
```

`npm run dev` probes `DATABASE_URL` / `REDIS_URL` and waits up to 120 s for them, so a cold start does not crash with `P1001`. Use `npm run dev:check` to test readiness only, or `node scripts/dev.mjs --timeout 30` to change the wait.

### First login

A production workspace has **one Owner account** and no demo users:

```bash
npm run db:fresh -- you@company.com "Your Name"
```

That wipes every table, re-runs migrations, bootstraps reference data (6 roles, 42 GL accounts, 7 pipeline stages, leave policies, expense categories, fiscal periods, settings, branding) and creates the owner. It refuses to run with `NODE_ENV=production` or while the API is on `:4000`, and asks for a typed `DELETE` (`CONFIRM=1` skips the prompt). Everything after that is created in the UI.

Demo data is development-only: `npm run db:seed` fills the CRM with sample leads/projects/invoices and throwaway logins (`sakib@ / sadia@ / rahim@ / karim@ / tanvir@ / nusrat@zoolyum.com`, password `zoolyum123`). It refuses to run with `NODE_ENV=production` and truncates business tables. Note: a bootstrapped production workspace (`db:fresh`/`db:bootstrap`) has its own owner password — the demo password above will not work there.

---

## Environment variables

### `apps/api/.env`

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `DATABASE_URL` | yes | — | PostgreSQL connection string (`…:5544/zoolyum_os?schema=public`) |
| `REDIS_URL` | yes | — | Redis for cache / rate limiting |
| `JWT_SECRET` | yes | — | Session signing key. ≥32 chars; production also enforces an entropy check (no `zoolyum`/`dev`/`secret` phrases, ≥16 distinct chars) |
| `JWT_EXPIRES_IN` | no | `7d` | Session lifetime |
| `PORT` | no | `4000` | API port |
| `FILE_URL_SECRET` | production | — | Signs file-download URLs. Must differ from `JWT_SECRET` |
| `CORS_ORIGINS` | production | — | Comma-separated allowed browser origins |
| `TRUST_PROXY` | no | `0` | `1` behind nginx/ALB so `X-Forwarded-For` is trusted |
| `ICLOCK_DEVICE_KEY` | fingerprint devices | — | Shared key the ZKTeco device appends to its server URL |
| `ICLOCK_ALLOW_ANONYMOUS` | no | `0` | `1` is a local-demo opt-in only; staging/production fail closed |

### Root `.env` (docker compose)

| Variable | Purpose |
| --- | --- |
| `JWT_SECRET` | Passed to the `api` container |
| `NEXT_PUBLIC_API_URL` | Baked into the web image at build time (e.g. `https://api.example.com/api`) |
| `CORS_ORIGINS`, `TRUST_PROXY` | Optional container overrides |

### Web (build time)

| Variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_API_URL` | API base URL compiled into the browser bundle. **Mandatory for a production build** |
| `ALLOWED_DEV_ORIGINS` | Dev-only: extra origins allowed to load `/_next` assets when the app is reached through a tunnel |

---

## Scripts reference

### Root

| Script | What it does |
| --- | --- |
| `npm run setup` | Env files, containers, migrations, optional demo seed |
| `npm run dev` | API (watch) + web (dev) together, with readiness wait |
| `npm run dev:stop` | Frees ports 3000/4000 and waits until released |
| `npm run dev:check` | Readiness probe only |
| `npm run dev:api` / `dev:web` | One side only |
| `npm run build` | Build API (`nest build`) then web (`next build`) |
| `npm run start` | Run both in production mode |
| `npm run typecheck` | `tsc --noEmit` for api + web |
| `npm run test:unit` | API unit suites (`node:test` via tsx) |
| `npm run test:smoke` | Live API smoke + authorization gate (needs API + demo data) |
| `npm run test:finance` | Ledger invariants: balance, AR/AP reconciliation, orphans, assets, VAT |
| `npm run test:portal` | Client portal regression (API-level) |
| `npm run test:flow` / `test:shoots` / `test:automation` | Flow module verification harnesses |
| `npm run test:e2e` | Playwright suite (starts API + web; needs demo data) |
| `npm run check` | typecheck + unit + smoke |
| `npm run db:up` / `db:down` | Start / stop Postgres + Redis |
| `npm run db:deploy` / `db:migrate` | Apply migrations / create a new one |
| `npm run db:seed` / `db:reset` | Demo seed / destructive reset + seed (dev only) |
| `npm run db:bootstrap` | Production bootstrap: roles + GL + reference data + owner |
| `npm run db:fresh` | **Destructive**: wipe, migrate, bootstrap, create owner |
| `npm run backup` / `db:restore` | Backup now / restore a verified backup |

### `apps/web`

| Script | What it does |
| --- | --- |
| `npm run dev` | Next dev server on :3000 |
| `npm run build` | Production build (requires `NEXT_PUBLIC_API_URL`) |
| `npm run start` | Serve the production build |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run test:e2e` | Playwright |

### `apps/api`

| Script | What it does |
| --- | --- |
| `npm run start:dev` | Nest watch mode |
| `npm run build` / `start:prod` | Compile to `dist/` / run it |
| `npm run prisma:generate` / `prisma:deploy` / `prisma:migrate` | Prisma workflow |
| `npm run bootstrap` / `prisma:seed` | Reference data + owner / demo data |
| `npm run test:unit` / `test:finance` | Unit suites / ledger invariants |

---

## Database

- **PostgreSQL 16**, 143 Prisma models, 75 migrations.
- Domains: identity & RBAC (`User`, `Role`, `Permission`, `WebAuthnCredential`, `AuditLog`), CRM (`Lead*`), clients (`Client*`), projects (`Project*`, `Deliverable*`, `Shoot*`, `ProjectReport*`), work (`Task*`, `TimeLog`, `SavedTaskView`), HR (`Employee*`, `Attendance*`, `Leave*`, `Payroll*`, `PerformanceReview`), finance (`Invoice*`, `Payment`, `CreditNote`, `Expense*`, `JournalEntry`, `GlAccount`, `FiscalPeriod`, `BankAccount`, `FixedAsset`, `VatRegister`, `Budget`, `Vendor*`), calendar (`CalendarItem`, `CalendarPlan`, `SavedCalendarView`), portal (`PortalUser`, `PortalReport`, `ClientComment`, `ClientDocument`), platform (`BrandingConfig`, `Settings`, `Notification*`, `Integration`, `TelegramLink`).
- Money is `Decimal`; day keys are strings (`YYYY-MM-DD`) to avoid timezone drift.

Migration workflow:

```bash
# edit apps/api/prisma/schema.prisma
npm run db:migrate -- --name add_something   # creates + applies (dev)
npm run db:deploy                            # apply on staging / production
```

The seed (`prisma/seed.ts`) is development-only. `prisma/bootstrap.ts` is the production path: it creates reference data and the owner without touching business tables.

---

## Authentication & permissions

- **Passwords** — bcryptjs hashes; policy (min length, lockout, max attempts) is configurable in Control → Security and enforced server-side.
- **Sessions** — JWT with `sub`, role and `tokenVersion`. Bumping `tokenVersion` invalidates every existing token for that user (used on password change / forced logout).
- **Fingerprint / WebAuthn** — `@simplewebauthn` registration and login, plus a dashboard time clock.
- **ZKTeco iClock** — devices push attendance to `/api/people/attendance/iclock` with `ICLOCK_DEVICE_KEY`; anonymous mode is a demo-only flag.
- **RBAC** — 6 roles (Owner, Finance, Sales/BD, Project Manager, Team Member, HR/Admin) mapped to a per-module permission matrix. The API enforces it in `PermissionsGuard`; the UI hides actions the role cannot perform, but never relies on that.
- **Client portal** — separate user table and token scope; a portal session can only ever read its own client's records.
- **Audit** — finance mutations, permission changes and portal actions write an audit row (who, what, before/after).

---

## Documents & the PDF engine

Every downloadable document is generated **in the browser** with jsPDF — no headless Chrome, no server renderer, so a PDF is produced even when the API is slow. All builders share one foundation so an invoice, a report and a payslip look like they came from the same company.

### Builders

| Builder | File | Where it is used |
| --- | --- | --- |
| `buildInvoicePdfAsync` | `lib/invoice-pdf.ts` | Invoice modal, public `/p/inv/:token` |
| `buildReceiptPdf` | `lib/invoice-pdf.ts` | Payment receipt (per payment row) |
| `buildPayslipPdf` | `lib/payslip-pdf.ts` | People → Payroll → payslip |
| `buildBusinessReportPdf` | `lib/reports-pdf.ts` | Capital → Reports (monthly / six-month / full) |
| `buildStatementPdf` | `lib/reports-pdf.ts` | Trial balance, P&L, balance sheet, cash flow |
| `buildProjectReportPdf` | `lib/project-report-pdf.ts` | Flow → project → progress report |
| `buildPortalReportPdf` | `lib/portal-report-pdf.ts` | Client portal report download |
| `buildCalendarPlanPdf` | `lib/calendar-plan-pdf.ts` | Calendar → plan PDF (+ public share link) |
| `buildVariancePdf` | `lib/calendar-plan-pdf.ts` | Calendar → plan vs actual |

### Typography

The app renders in **Inter** (UI), **Outfit** (display) and **Noto Sans Bengali**. jsPDF only ships Helvetica, which is why an exported document used to look nothing like the screen. The PDF engine therefore embeds the product typeface:

- `apps/web/public/fonts/` holds `Inter-Regular / Bold / Italic / BoldItalic` and `HindSiliguri-Regular / Bold` (TTF — jsPDF cannot read woff2).
- `ensurePdfFonts()` fetches them once per tab and caches the base64.
- `registerPdfFonts(doc)` embeds **Hind Siliguri** (the ৳ sign and Bengali glyphs Helvetica cannot draw).
- `useBodyFont(doc)` embeds **Inter** and points the document at it.
- `pdf-base.ts` routes every string per glyph: Latin → `docFontFamily(doc)`, Bengali (U+0980–U+09FF, which includes ৳) → `hind-siliguri`. Measurement follows the same rule, so wrapping and drawing never disagree.

Rules for new code:

1. Never call `doc.text(...)` — use `pdfText(doc, text, x, y, opts)`.
2. Measure with `pdfWidth(doc, text)` / wrap with `pdfSplit(doc, text, width)`.
3. Set the family with `docFontFamily(doc)`, not a hard-coded `"helvetica"`.
4. Fit one-line footers with `fitTextToWidth(doc, text, room)` — never `text.slice(0, n)` (that cut addresses mid-word).
5. If the document opts into Inter, call `useBodyFont(doc)` right after `registerPdfFonts(doc)`; if the font fetch fails, the builder silently degrades to Helvetica and still produces a valid file.

### Images (logo, signature, QR)

- `resolveBrandingImages(branding)` fetches remote logos/signatures and converts them to data URLs.
- `preparePdfImage(dataUrl)` redraws any bitmap on a **white canvas** and returns a PNG data URL. jsPDF's WebP reader drops the alpha channel and paints every transparent pixel black — this is what made uploaded signatures print as a black block. SVG is passed through untouched so it stays vector.
- `pdfImageFormat(src)` picks the jsPDF reader from the data-URL header / extension. (Substring-matching the whole string was a bug: base64 payloads contain `webp`/`jpg` by chance.)

### Layout contract

- A4 portrait, millimetres, created only through `createA4Pdf()`, which asserts the page size (`isA4`).
- Every builder draws its own footer: brand + address on the left, `Page x of y` on the right, credit line centred. Long addresses shorten on a word boundary with `…`.
- Amounts use `formatBDT` (lakh/crore grouping) and the ৳ symbol.

### Adding a new document

```ts
import { ensurePdfFonts, registerPdfFonts, useBodyFont, resolveBrandingImages } from "./invoice-pdf";
import { createA4Pdf, docFontFamily, pdfText, pdfSplit, fitTextToWidth } from "./pdf-base";

export async function buildSomethingPdf(data: X, branding?: InvoiceBranding | null): Promise<jsPDF> {
  await ensurePdfFonts();
  const withImages = await resolveBrandingImages(branding ?? null);
  const doc = createA4Pdf();
  registerPdfFonts(doc);
  useBodyFont(doc);
  const font = docFontFamily(doc);
  doc.setFont(font, "normal");
  pdfText(doc, "Hello", 14, 20);
  return doc;
}
```

---

## Notifications & integrations

| Integration | How it works |
| --- | --- |
| **In-app notifications** | Per-user records + preferences, surfaced in the header bell and the notification centre |
| **Telegram** | `telegram` module: bot token in Control, webhook **or** long-polling, group + DM delivery, per-staff link codes (`TelegramLink`), staff reach and a send log; also serves bot commands (today's work, attendance, meetings) |
| **WhatsApp** | `whatsapp` module: Cloud API sender with named templates, webhook receiver, trigger rules and de-duplication per invoice/template; public invoice links can be sent straight from Capital |
| **ZKTeco iClock** | Attendance push endpoint guarded by a device key (`ICLOCK_DEVICE_KEY`) |
| **WebAuthn** | Fingerprint / security-key login and the dashboard time clock |
| **Integration cards** | Google Calendar, Stripe, Slack and QuickBooks appear in Control → Integrations as status cards; Telegram and WhatsApp are the live channels |
| **Email** | Transactional sends go through the notification service (portal invites, reminders) using the editable templates in Control |

---

## Backups & restore

```bash
npm run backup                          # one backup now
npm run db:restore -- --list            # what is available
npm run db:restore                      # restore the newest
npm run db:restore -- --from "E:\zoolyum-backups\2026-11-22_21-00-03"
```

Each folder (default `E:\zoolyum-backups`, override with `BACKUP_DIR`) contains:

- `zoolyum-os.dump` — `pg_dump` custom format
- `uploads.tgz` — user files
- `secrets.env` — `JWT_SECRET` + `FILE_URL_SECRET` (**treat as a password**)
- `manifest.json` — SHA-256 hashes of every file

Restore verifies the hashes **before** dropping anything, recreates the database, re-extracts uploads and applies newer migrations. Retention is 30 days (`BACKUP_KEEP_DAYS`).

On Windows the Task Scheduler entry **Zoolyum OS Daily Backup** runs `scripts\backup.cmd` at 21:00 and appends to `%LOCALAPPDATA%\zoolyum-backup-task.log`. It only runs while you are logged in — keep a copy of the newest folder on external storage.

---

## Deployment

### Docker Compose profiles

```bash
docker compose up -d postgres redis                 # default: data services
docker compose --profile app up -d --build          # api + web containers
docker compose --profile backup run --rm backup     # one-off pg_dump
```

### Production checklist

1. **Environment** — the API refuses to start without a strong `JWT_SECRET` (≥32 chars, entropy-checked in production). Set `CORS_ORIGINS`, `FILE_URL_SECRET` and `TRUST_PROXY=1` when behind nginx/ALB. Set `ICLOCK_DEVICE_KEY` if fingerprint devices are used.
2. **Database** — `npx prisma migrate deploy --schema apps/api/prisma/schema.prisma`.
3. **First login** — bootstrap, never the demo seed:
   ```bash
   BOOTSTRAP_OWNER_EMAIL=you@company.com \
   BOOTSTRAP_OWNER_PASSWORD='a-long-random-password' \
   npm run db:bootstrap
   ```
4. **Web build** — `NEXT_PUBLIC_API_URL` is compiled in and mandatory:
   ```bash
   docker compose --profile app build --build-arg NEXT_PUBLIC_API_URL=https://api.example.com/api
   ```
5. **Health checks** — load balancers should use `GET /api/health/ready` (PostgreSQL + Redis); `GET /api/health` is a cheap liveness probe.
6. **Backups** — schedule `npm run backup` and copy the folders off the machine.
7. **TLS / proxy** — terminate TLS at nginx or the platform load balancer, set `TRUST_PROXY=1`, forward `X-Forwarded-For` / `X-Forwarded-Proto`.

The laptop → VPS migration is documented step by step in [`docs/local-to-vps.md`](docs/local-to-vps.md).

---

## Testing & CI

| Suite | Command | Scope |
| --- | --- | --- |
| Unit | `npm run test:unit` | Finance kernel, date keys, deliverable status (24 tests) |
| Ledger invariants | `npm run test:finance` | Balance, AR/AP reconciliation, orphans, assets, VAT |
| Smoke + authz gate | `npm run test:smoke` | Live API: every module responds, unauthorized calls are rejected |
| Portal regression | `npm run test:portal` | Portal scoping and API behaviour |
| Flow harnesses | `npm run test:flow` / `test:shoots` / `test:automation` | Projects, shoots, automation |
| E2E | `npm run test:e2e` | Playwright: invoices (view/download), branding, finance, portal, payroll, people authz |

`npm run check` runs typecheck + unit + smoke — the fast gate before a push.

CI (`.github/workflows/ci.yml`) has two jobs:

1. **static** — `npm ci`, `prisma generate`, typecheck, unit tests, full build.
2. **e2e** — Postgres 16 + Redis 7 services, `migrate deploy`, demo seed, start API, smoke + portal, then Playwright; traces and screenshots are uploaded on failure (7 days).

---

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `Cannot connect to the Docker daemon` | Open Docker Desktop, wait for “Engine running”, re-run `npm run setup` |
| `Can't reach database server at localhost:5544` | `npm run db:up`, then `docker compose ps` |
| `EADDRINUSE :3000` / `:4000` | `npm run dev:stop` (waits for release), then `npm run dev` |
| `Cannot find module '…/dist/…'` | Two watch servers share `apps/api/dist` — stop the extra one |
| Login fails / empty CRM | `npm run db:fresh -- you@company.com "Your Name"` (clean) or `npm run db:seed` (demo) |
| Migrations out of sync | `npm run db:deploy` |
| PDF has Helvetica instead of Inter | `/fonts/Inter-*.ttf` missing from `apps/web/public/fonts` (they must ship with the build) |
| Signature/logo prints as a black block | An image bypassed `resolveBrandingImages` / `preparePdfImage` — always route bitmaps through them |
| Bengali text renders as boxes in a PDF | The builder skipped `registerPdfFonts(doc)` |
| Tunnel loads HTML but no CSS/JS | Set `ALLOWED_DEV_ORIGINS` to include the tunnel domain (dev only) |

---

## Conventions

- **TypeScript everywhere**, strict mode; no `any` in new API code (DTOs + Prisma types instead).
- **Server owns the rules.** The UI hides what a role cannot do, but the guard is the source of truth.
- **One record per thing.** Never copy a number into another table — join it.
- **Documents** — always go through the PDF foundation (see [Documents & the PDF engine](#documents--the-pdf-engine)); never call `doc.text` or hard-code a font.
- **Migrations** — additive and reversible; name them (`20261125144429_shoot_deliverable_auto_link`).
- **Commits** — Conventional Commits (`feat(flow): …`, `fix(capital): …`, `chore(dev): …`).
- **Docs** — every non-trivial module change gets a note in `docs/` (spec, audit or report), linked from the [documentation index](#documentation-index).

---

## Documentation index

| Document | Contents |
| --- | --- |
| [`docs/zoolyum-os-master-prd.md`](docs/zoolyum-os-master-prd.md) | Master product requirements: goals, roles, data flow, all modules |
| [`docs/design-system.md`](docs/design-system.md) | Colour, type, spacing, components, dark mode |
| [`docs/calendar-module-spec.md`](docs/calendar-module-spec.md) | Calendar specification (1 100+ lines) |
| [`docs/capital-finance-upgrade.md`](docs/capital-finance-upgrade.md) | Finance module architecture and accounting controls |
| [`docs/dollar-desk.md`](docs/dollar-desk.md) | Client FX sales desk |
| [`docs/vendor-liabilities.md`](docs/vendor-liabilities.md) | Accounts payable for commitments |
| [`docs/people-hrm-upgrade.md`](docs/people-hrm-upgrade.md) | HRM upgrade notes |
| [`docs/attendance-fingerprint-login.md`](docs/attendance-fingerprint-login.md) | Attendance, ZKTeco devices, fingerprint login |
| [`docs/project-shoot-deliverables-reporting.md`](docs/project-shoot-deliverables-reporting.md) | Shoots, deliverables, campaign reporting |
| [`docs/client-portal-billing-reports.md`](docs/client-portal-billing-reports.md) | Portal billing and report downloads |
| [`docs/portal-hardening.md`](docs/portal-hardening.md) | Portal security remediation log |
| [`docs/scoring-engine.md`](docs/scoring-engine.md) | Client health and project risk scoring |
| [`docs/dashboard-business-insights.md`](docs/dashboard-business-insights.md) | Dashboard metrics and charts |
| [`docs/production-readiness-fixes.md`](docs/production-readiness-fixes.md) | Blocker fixes before production |
| [`docs/local-to-vps.md`](docs/local-to-vps.md) | Move the workspace from a laptop to a VPS |
| [`docs/qa-*.md`](docs) | Module QA audits (pulse, accounts, flow, tasks, people, capital, portal, calendar) |

---

Built and maintained for **Zoolyum** — an agency that would rather ship work than reconcile spreadsheets.
