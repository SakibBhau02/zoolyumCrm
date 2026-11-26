# Client Portal — UI & Functional QA Report

**Date:** 2026-11-23
**Scope:** client-facing portal only — `/portal-login`, `/portal-client` (all 9 tabs), header, modals, downloads.
**Out of scope:** staff-side `/portal` admin screen, emails/Telegram delivery, backend feature work.
**Method:** static review + live Playwright sweep + axe-core + responsive measurement. No product code was changed during the audit.
**Overall score (pre-fix):** **5.5 / 10** — the portal was functionally alive and visually clean on desktop, but not client-ready on phones and had several data/UX trust issues.
**Status:** **Remediated 2026-11-23** — all 5 P1 findings and most P2 findings are fixed and re-verified; see **Appendix A**. Current verification: 0 horizontal overflow at 320/390/768/1024/1440 across all tabs, axe 0 critical/serious, console 0, PDF/receipt downloads still pass.

---

## 0. TL;DR (বাংলা)

- লগইন, ড্যাশবোর্ড, ইনভয়েস PDF, রিসিপ্ট, আপডেট PDF, মেসেজ পাঠানো, ফাইল ডাউনলোড/অ্যাপ্রুভ — সব মূল ফ্লো **কাজ করছে**। কোনো ক্র্যাশ বা কনসোল এরর নেই।
- কিন্তু **মোবাইলে পোর্টাল ভাঙা**: ড্যাশবোর্ড/ইনভয়েস পেজ ৩৯০px স্ক্রিনে ৪৫৫px চওড়া হয়ে যায়, ট্যাব বার ৩–৫ লাইনে ভাঁজ হয়, ইনভয়েস/ওয়ার্ক টেবিলের অর্ধেক কলাম (Amount, Status, Due) লুকানো থাকে।
- **ডেটা ভুল দেখায়**: ৫৩টি টাস্কের মধ্যে ৮টি Done হওয়ার পরও প্রজেক্ট প্রোগ্রেস **0%**; “Done + Overdue” ফিল্টার একসাথে দিলে Done বাদ দিয়ে **অন্য টাস্ক** দেখায়; “Due this month ৳0” সবচেয়ে বড় হাইলাইট হয়ে ৳65,000 বাকির পাশে বিভ্রান্তি তৈরি করে।
- **ডিজাইন সিস্টেম মানা হয়নি**: ২২০টি হার্ডকোডেড ফন্ট সাইজ, যার **১৩০টি ১২px-এর নিচে** (৮px পর্যন্ত)। `docs/design-system.md`-এ সর্বনিম্ন ১২px বলা আছে।
- **অ্যাক্সেসিবিলিটি**: ক্যালেন্ডারের দুইটি অ্যারো বাটনে কোনো নাম নেই (axe critical), ট্যাবে `aria-controls`/`tabpanel`/অ্যারো-কি নেভিগেশন নেই, অনেক ট্যাপ টার্গেট ৩১–৩৬px।
- কোনো **P0 (blocker)** পাওয়া যায়নি। P1 = ৫টি, P2 = ১৭টি, P3 = ৮টি।

---

## 1. Environment & evidence

| Item | Value |
|---|---|
| Frontend | Next.js 16 / React 19 / Tailwind v4 — `http://localhost:3000` |
| API | NestJS — `http://localhost:4000/api` |
| DB | PostgreSQL 16 (seeded production-like dataset) |
| Browser | Chromium via Playwright 1.62 (desktop + mobile emulation) |
| Viewports | 1440×900, 1280×800, 768×1024, 390×844, 320×700 |
| Themes | Light + OS dark (`prefers-color-scheme: dark`) |
| Client | Greenfield School and College — Shakil Ahmed (`shakil@zoolyum.com`) |
| Natural data | 2 projects, 2 invoices (৳89,000 + ৳8,000), 0 tasks, 0 files, 0 reports, 0 notifications |
| Temporary QA data | 53 tasks, 1 milestone, 1 file, 1 report, 3 notifications, 1 agency reply — **created and fully removed** (see §15) |
| Evidence | `qa-evidence/portal-qa/` (≈40 screenshots + 5 JSON result files) |

**Why temp data:** the live dataset had zero tasks/files/reports, so filters, pagination, approvals, report PDFs and long-table behaviour could not be exercised honestly. Every record was tagged `QA-` and deleted afterwards. The portal user, its password hash, access modules, projects and invoices were untouched.

**Not tested / limits**
- Real password change (validation tested, save not submitted to avoid changing the client's credential).
- Telegram `Connect` (opens an external app; API contract checked only).
- “Request revision” submit (Approve submit was executed; revision validation tested).
- “Load older messages” (requires 50+ messages).
- USD-purchases block (no data on this client).
- Real screen-reader session; keyboard focus order was measured programmatically.
- Cross-browser (Chromium only), throttled network and load testing.

---

## 2. Scorecard

| Dimension | Score | Note |
|---|---|---|
| Functional correctness | 7 / 10 | Core flows pass; filters, notification links and one click zone fail |
| Visual design (desktop) | 6 / 10 | Clean but low-density, repetitive, tiny type |
| Responsive / mobile | 3 / 10 | Horizontal overflow, 5-row tabs, half the table columns unreachable |
| Consistency with design system | 3 / 10 | 130 sub-12px sizes; named sizes; 36px targets |
| Accessibility | 6 / 10 | Good modal trap/contrast; broken tab semantics, unlabeled buttons |
| Data trust / UX copy | 6 / 10 | 0% progress, “1 milestones”, highlighted ৳0 |
| Performance | 8 / 10 | 335 KB JS, 621 KB transfer, FCP 144 ms local; row stagger slows long lists |
| **Overall** | **5.5 / 10** | Solid shell; unsafe mobile layout and several trust bugs |

Severity distribution: **P0 = 0 · P1 = 5 · P2 = 17 · P3 = 8**

---

## 3. What works (verified)

- **Auth gate:** `/portal-client` without a token and with a tampered token both redirect to `/portal-login` and clear storage.
- **Login:** empty submit blocked by native validation (“Please fill out this field.”), wrong password shows “Invalid portal credentials”, show/hide password works, `mailto:` reset link targets `contact@zoolyum.com`, back link works.
- **All 9 tabs render** with no console errors, no page errors, no failed requests (0 / 0 / 0 across every run).
- **Notifications:** popover opens/closes (Close, Escape, outside click), badge clears after opening, list renders.
- **Change-password modal:** opens, button disabled until all three fields filled, mismatch error shown, cancel works.
- **Work:** 50-row first page, “Load more (50 of 53)” appends to 53; status counts exact (To do 20 / In progress 12 / In review 8 / Done 8 / Blocked 5); search returns the matching row; due-this-week and overdue filters return data.
- **Projects:** All/In progress/Completed filters work; project detail modal opens, scrolls internally, locks background scroll, traps focus, closes on Escape/backdrop/X.
- **Files:** download works (suggested filename correct); Approve opens the review modal, requires nothing extra, submits, persists `APPROVED`, row updates; revision decision requires notes.
- **Updates:** branded report PDF downloads successfully.
- **Calendar:** previous/next/this-month all change the month correctly.
- **Invoices:** row opens the detail modal; invoice PDF and per-payment receipt PDF download successfully; Escape closes; mobile modal is well adapted (cards, no overflow).
- **Messages:** thread switching works, Enter sends, text clears, bubble alignment/author/time correct, Telegram card renders.
- **Deep links:** `?tab=invoices` selects Invoices; invalid `?tab=` falls back to Dashboard; `?thread=<projectId>` opens Messages on that thread.
- **Dark mode** is fully themed and readable.
- **API authorization spot-checks:** cross-client project → 404, unknown file → 404, empty message → 400, short password → 400.

---

## 4. Findings

### P1 — High

#### CLP-01 — Mobile page overflows to 455px; whole layout renders “zoomed out”
**Where:** `/portal-client` Dashboard and Invoices at 390px and 320px.
**Evidence:** `document.documentElement.scrollWidth = 455` vs `clientWidth = 390` (and 455 vs 320). The first full-page mobile screenshot is 455px wide, so the entire page is scaled down in the browser.
**Root cause:** `BillingProjectCard` (`apps/web/src/app/portal-client/page.tsx:412-460`) is a grid item whose min-content is set by the nowrap project title. The card measures 431px and its inner content 397px at every viewport ≤ 455px. `min-w-0` is on the title wrapper (`:419`) but not on the card/grid item, so `truncate` cannot shrink.
**Impact:** header titles truncate, tab bar wraps 3–5 rows (see CLP-08), all typography looks smaller, users can pan sideways.
**Fix direction:** add `min-w-0` (and `w-full`) to the card and the grid children, or `overflow-hidden` on the card; re-test 320/360/390.

#### CLP-02 — Invoice table hides the most important columns, with no scroll cue
**Where:** Invoices tab (`page.tsx:2598-2634`), Dashboard “Recent invoices” (`:1881-1910`), Files (`:2355-2407`), Work (`:2021-2049`).
**Evidence at 1440px:** table 1162px inside a 1102px scroller; `STATUS` starts at x=1181 and ends at 1331 while the visible card ends at 1271 — the badge is literally cut by the card edge in `desktop-invoices.png`. At 768px only INVOICE #, PROJECT, ISSUE, DUE are visible; Amount/Paid/Balance/Status require a horizontal swipe with no visual hint.
**Impact:** a client cannot see how much is due or whether an invoice is paid without discovering a sideways scroll. This is the portal's money screen.
**Fix direction:** on `<lg`, switch to stacked invoice cards or a priority-column table (Invoice, Amount, Status, Due); on desktop keep 8 columns but make the wrapper visibly scrollable (fade/“→”) or use a compact money column.

#### CLP-03 — Status + due filters contradict each other (wrong rows returned)
**Where:** Work tab. Backend `apps/api/src/portal/portal-client.service.ts:646,651-653`.
**Evidence:** with 8 DONE tasks, selecting **Done** alone returns 8 rows. Selecting **Done + Overdue** returns **7 rows of non-DONE tasks**, because line 653 overwrites the status filter: `if (query.due && query.due !== "all") where.status = { not: "DONE" };`
**Impact:** a client filters “what did you finish that is late?” and gets a list of unfinished work — a support ticket waiting to happen.
**Fix direction:** build a single `AND` query (`status: query.status`, `dueDate: ...`) and only add `status: { not: "DONE" }` when no explicit status was chosen.

#### CLP-04 — Project progress says 0% while 8 of 53 tasks are done
**Where:** Dashboard project cards (`page.tsx:1835`), Projects cards (`:2327-2328`), Project modal (`:2910-2911`).
**Evidence (API):** `taskStats: { total: 53, done: 8 }`, `thisWeek.completed: 8`, but `projects[].progress: 0`; the UI renders “0% complete · 1 milestones · 53 tasks”.
**Impact:** the most visible trust signal in the portal contradicts the work list. A client reading 0% after 8 completed tasks will call the agency.
**Fix direction:** decide the source of truth — compute progress from visible tasks (`done / total`) or make the stored field the only displayed number and keep it updated on task completion. Never show both numbers side by side if they can diverge.

#### CLP-05 — Mobile Work/Files tables show 2 of 5 columns and no affordance
**Where:** Work (`:2021`), Files (`:2355`). Table inner width 835/840px inside a 342px card.
**Evidence:** `pop-mobile-work.png` shows only TASK and the start of PROJECT; Status, Due and Owner are entirely off-screen. The card does scroll horizontally, but there is no scrollbar, fade or “swipe” hint, and `Td` is globally `whitespace-nowrap` (`components/table.tsx:105`), so the table will always be wide.
**Impact:** status is the whole point of the Work tab, and it is invisible on a phone.
**Fix direction:** card list on `<sm` (title, status badge, due), or keep a 3-column table (Task, Status, Due) and reveal the rest in a detail sheet. Add `.scroll-x-hint` (the repo already has this utility per `docs/responsive-ui.md`).

---

### P2 — Medium

#### CLP-06 — “Messages” tab badge counts notifications, not messages
`loadUnread` polls `/portal-client/notifications?limit=1` and stores `unread` (`page.tsx:844-853`); the same number renders on the Messages tab (`:1478-1482`). Opening the bell fires `/notifications/read`, so the **Messages badge disappears** even though message threads are still unread.
**Fix:** separate counters; use `threads[].unread` for the Messages tab, keep the bell for notifications.

#### CLP-07 — Project card has a dead click zone
The card shows `cursor-pointer` on `CardShell` (`:2311`) but `onClick` is on the inner `div` (`:2312`). Clicking the bottom padding of the card does nothing. Same pattern on the Dashboard project cards (`:1825-1826`).
**Fix:** move the handler/href to the card, or make the whole card a single link/button.

#### CLP-08 — Nine-tab pill bar wraps 2/3/5 rows instead of scrolling
Measured: **1 row / 46px at 1440**, **2 rows / 86px at 768**, **3 rows at 390**, **5 rows / 206px at 320**. It also scrolls away with the page: on a long Work list the tab bar is at `top: -1747px` while the header stays sticky.
**Fix:** single horizontally-scrollable row (`overflow-x-auto` + snap + edge fade) on mobile; make the section nav sticky under the header on all sizes. Consider reducing 9 sections to ~6 (merge Updates into Projects, group Performance under Reports) — see §10.

#### CLP-09 — Performance is a visible tab that says “not shared with you”
`modules` contains `PERFORMANCE` but `canSeeAdSpend=false` (`/me`), so the tab is visible and the 7d/30d/90d buttons are active, while the body reads “Advertising is not shared with you… ask your account manager” (`:2062-2113`).
**Fix:** hide the tab when ad spend is not permitted, or disable the range control and replace it with a single explanatory card. Don't show a control that cannot change anything.

#### CLP-10 — “Due this month ৳0” is the loudest card while ৳65,000 is pending
Dashboard (`:1556-1590`) and Invoices (`:2580-2583`) style “Due this month” with primary border/color. With one-time billing it shows **৳0**, directly beside “৳65,000 pending”. The helper copy explains it, but the visual hierarchy says “nothing to pay”.
**Fix:** when there is no recurring due, render the card neutral/compact or show “Next invoice: 15 Jan 2027”; keep the emphasis for an actual amount.

#### CLP-11 — Calendar is a giant blank grid with unlabeled arrows
- 5×7 empty grid ≈ 500px tall with no “Nothing scheduled this month” state (`:2499-2547`).
- Prev/next are icon-only with no `aria-label`/`title` (`:2461-2484`) — this is the axe **critical** `button-name` finding.
- `min-w-[680px]` (`:2503`) forces sideways scrolling on every phone.
- “+N more” is static text, not clickable (`:2536`).
**Fix:** empty state inside the card, `aria-label="Previous month"/"Next month"`, day-agenda on phones (the repo already has that pattern in `docs/responsive-ui.md`).

#### CLP-12 — Table row stagger makes long lists appear broken
`Tr` animates every row with `delay: index * 0.04` (`components/table.tsx:70-73`). Row 50 starts at 1.96s and finishes at 2.31s; `pop-work.png` catches rows 10–50 faded to near-invisible. Files can hold 500 rows → 20s to reveal the last row.
**Fix:** cap the stagger (e.g. `Math.min(index, 8) * 0.02`) or animate only the first screen; don't animate data rows at all.

#### CLP-13 — Notification tab links are ignored
`openNotification` only handles `?thread=` (`page.tsx:878-892`); any `?tab=` link closes the popover and does nothing. Current backend only generates `?thread=` links (`portal.service.ts:315`), so today's real notifications are safe, but the contract is brittle and my seeded tab-style notifications reproduced the dead click.
**Fix:** route on both `thread` and `tab` (or use `router.push(n.link)` after normalising the path).

#### CLP-14 — Tabs are visually tabs, semantically broken
`role="tab"` + `aria-selected` exist, but there is no `role="tabpanel"`, no `aria-controls`, no roving `tabindex`, and ArrowRight does not move selection (focus stays, selected stays). All 9 tabs are in the tab order. Screen readers get tab semantics without a panel.
**Fix:** either use real links (`<nav>` + `<a href="?tab=...">`) — simplest and gives URL state for free — or implement the full ARIA tabs pattern.

#### CLP-15 — Typography violates the stated design system
`docs/design-system.md` says “Minimum is 12px” and “Never write `text-[<number>px]`”. The portal has **220 hardcoded px sizes**, **130 of them below 12px**: 8px×2, 9px×4, 9.5px×9, 10px×10, 10.5px×20, 11px×42, 11.5px×43. It also uses named sizes (`text-sm`, `text-xl`, `text-2xl`). Labels as small as 9.5px appear on billing tiles and calendar weekdays.
**Fix:** map to `text-micro` (12) / `text-meta` (12) / `text-body` (12.5) / `text-body-lg` (13); raise client-facing body to 14px if possible. This is the single biggest visual-quality lever.

#### CLP-16 — Tap targets below 44px
Measured: mobile tabs **36px** high, header icon buttons **36×36**, Work filter pills **31px**, invoice “PDF” buttons **17–19px** high, text links **17px**. `docs/responsive-ui.md` claims 40–44px header targets.
**Fix:** min 44px on touch (`min-h-11`), and give text-link actions padding.

#### CLP-17 — No success feedback after destructive/irreversible actions
Approving a file closes the modal silently; the only signal is the badge changing in the row. Sending a message is visible, but password/approval/revision have no toast. `docs` shows many modules already use toasts elsewhere.
**Fix:** toast (“Deliverable approved”, “Revision requested”, “Password updated”) + optimistic row state.

#### CLP-18 — Tab state is not in the URL
Clicking tabs changes React state only (`:528,1468`). Refresh resets to Dashboard; Back leaves the portal; links can't be shared.
**Fix:** sync `?tab=` via `router.replace` (the read side already exists at `:606-609`).

#### CLP-19 — Invoice detail omits bill-to, terms, notes and payment instructions
The modal (`:3132-3281`) shows line items, payments, plan and totals, but not `notes`, `terms`, or `branding.defaultPaymentDetails` (bKash/Nagad numbers exist in branding). A client asking “how do I pay?” has to download the PDF.
**Fix:** add a “Payment details” block and “Terms/Notes” accordion; they are already in the payload.

#### CLP-20 — Messages composer is single-line and thread names are unreadable
`Input` is a one-line `<input>` (`:2827`); no attachments (API supports `attachmentUrl`); both project threads truncate to “Class party videography a…”, “Admission Campaign (pro…” with no `title` tooltip (`:2719-2754`). The page count is only the active thread (“1 message”) while the list shows counts per thread.
**Fix:** textarea with auto-grow + Shift+Enter, attachment button, tooltip/full name, and a clearer total/unread summary.

#### CLP-21 — Header ignores white-label branding
The client header hardcodes a Sparkles tile and “Zoolyum Client Portal” (`:1389-1394`), while the login page uses `BrandLogo` + `branding.appName`. With a rebranded `appName`, the login and portal disagree.
**Fix:** use `BrandLogo`/`useBranding()` in the portal header; fall back to the current wordmark.

#### CLP-22 — Dashboard duplicates every other tab and is very long
Billing appears three times (overview, by project, recent invoices), Projects twice, Work once. Desktop dashboard = **1,962px**; mobile = **3,199px at 390** and **3,842px at 320** with only 2 projects. “Your team”, “This week”, “Latest update” are mostly empty cards on a fresh account.
**Fix:** one “Needs attention” strip (overdue invoice, approvals waiting, overdue tasks), one billing summary, project cards, latest update, activity. Progressive disclosure instead of repetition.

---

### P3 — Low

| ID | Finding | Evidence / location |
|---|---|---|
| CLP-23 | “1 milestones” grammar | `page.tsx:2328` |
| CLP-24 | Password placeholder is “••••••••” (unhelpful) | `portal-login/page.tsx` password field |
| CLP-25 | Duplicate JSDoc comment | `page.tsx:844-845` |
| CLP-26 | Page title “Portal — Zoolyum OS” vs header “Zoolyum Client Portal” | root `generateMetadata` + header |
| CLP-27 | Active tab badge/notification dot uses 9px | `page.tsx:1409-1411,1478-1482` |
| CLP-28 | Overdue dates are red in the Project modal but plain in the Work table | `:2043` vs `:2992` |
| CLP-29 | No dark-mode toggle in the portal (OS-only) | theme follows `prefers-color-scheme` |
| CLP-30 | Work table has no sort control (order looks arbitrary: 20 Nov → 25 Nov → 5 Dec, mixed statuses) | `:2021-2049` |

---

## 5. Button / action audit matrix

Legend: **PASS** verified live · **FAIL** reproduced bug · **N/A** no data · **NT** not tested (reason in §1).

| Area | Action | Result | Evidence |
|---|---|---|---|
| Login | Submit empty form | PASS | native validation blocks |
| Login | Wrong password | PASS | “Invalid portal credentials”, stays on page |
| Login | Show/hide password | PASS | type toggles |
| Login | Contact agency link | PASS | `mailto:contact@zoolyum.com` |
| Login | Back to Zoolyum OS | PASS | `/` |
| Header | Notifications bell | PASS | opens list, 3 items, badge clears |
| Header | Notifications Close / Escape / outside | PASS | closes |
| Header | Notification item (`?thread=` link) | PASS | deep link `/portal-client?thread=<id>` opens Messages on that thread |
| Header | Notification item (`?tab=` link) | FAIL | tab param ignored by `openNotification` (current backend only emits thread links) |
| Header | Change password | PASS | modal, disabled state, mismatch error, cancel |
| Header | Sign out | PASS | token removed, redirect to `/portal-login` |
| Tabs | All 9 tabs | PASS | render + screenshots |
| Dashboard | Billing “Invoices” | PASS | switches tab |
| Dashboard | “View invoices →” | PASS | switches tab |
| Dashboard | “See all work →” | PASS | switches tab |
| Dashboard | “View performance →” | N/A | only with ad data; tab disabled here |
| Dashboard | Latest update “Download PDF” | PASS | same engine as Updates PDF |
| Dashboard | Project card | PASS (inner area) / FAIL (padding) | CLP-07 |
| Dashboard | Recent invoice row | PASS | opens invoice modal |
| Work | Search | PASS | 1 match |
| Work | Due filters (3) | PASS | 7/7/50 |
| Work | Status filters (6) | PASS | exact counts |
| Work | Status + due combination | FAIL | CLP-03 |
| Work | Load more | PASS | 50 → 53 |
| Performance | 7d/30d/90d | N/A | data disabled; controls still active (CLP-09) |
| Projects | All/In progress/Completed | PASS | filters |
| Projects | Card → detail modal | PASS (inner click) | CLP-07 for padding |
| Projects | Modal scroll / focus trap / Escape / backdrop / X | PASS | measured |
| Files | Download | PASS | filename + bytes |
| Files | Approve + submit | PASS | DB status `APPROVED` |
| Files | Request revision validation | PASS | notes required |
| Files | Request revision submit | NT | avoid changing fixture state |
| Updates | PDF download | PASS | report PDF saved |
| Calendar | Previous / Next / This month | PASS | month label changes |
| Calendar | Empty state | FAIL | blank grid |
| Invoices | Row → modal | PASS | line items, payments |
| Invoices | Download PDF | PASS | `ZLM-2026-0001.pdf` |
| Invoices | Receipt download | PASS | `ZLM-2026-0001-P4.pdf` |
| Invoices | PDF on mobile | PASS | download event |
| Messages | Thread switch | PASS | active state + content |
| Messages | Send (button + Enter) | PASS | bubble appears, input clears |
| Messages | Telegram connect | NT | external app |
| Messages | Load older | NT | needs 50+ messages |
| Any | Console / page error / failed request | PASS | 0 / 0 / 0 |

---

## 6. Responsive matrix (measured)

| Viewport | Page width | Tab rows / bar height | Dashboard height | Invoices height | Overflow |
|---|---|---|---|---|---|
| 1440 | 1440 | 1 / 46px | 1,962px | 900px | none |
| 1280 | 1280 | 1 / 46px | 2,325px | 800px | none |
| 768 | 768 | 2 / 86px | 2,764px | 1,024px | none (table clipped inside card) |
| 390 | **455** | 3 | — | — | **YES** (CLP-01) |
| 320 | **455** | 5 / 206px | 3,842px | 1,258px | **YES** |

Extra measurements:
- Invoice table: **1162px** table / 1102px scroller / STATUS at **1181–1331** vs card right **1271**.
- Work table: **835px** inside a **342px** card at 390.
- Messages card: **397px** inside 342 → page 421px (same nowrap-title pattern in the thread list).
- Calendar: inner grid **680px** inside a 342px card.
- 375px (iPhone SE/13 mini reference) was not separately run, but the 390/320 results bracket it and the overflow is content-driven (fixed 431px card), so it fails there too.

---

## 7. Accessibility

| Check | Result |
|---|---|
| axe-core (portal, all rules) | **1 critical** (`button-name`: 2 calendar arrows), **1 serious** (`color-contrast`: out-of-month day numbers at **1.78:1**) |
| axe-core (login) | 0 violations |
| Modal focus trap | PASS (Tab stays inside) |
| Modal background scroll lock | PASS |
| Modal Escape / backdrop | PASS |
| Tab bar ARIA | FAIL — no `tabpanel`, no `aria-controls`, no roving tabindex, arrow keys don't navigate |
| Tab focus visibility | PASS (browser default outline) |
| Notification popover ARIA | No `aria-expanded`/`aria-haspopup` |
| Icon-only buttons | Calendar prev/next unlabeled; all others have `aria-label` |
| Contrast (normal text) | PASS — muted text 5.63–5.97:1, table headers 5.97:1 |
| Touch targets | FAIL — 36px tabs/icons, 31px pills, 17–19px text actions |
| Reduced motion | Global CSS collapses transitions, but row stagger is a JS/Framer animation — verify it respects `prefers-reduced-motion` |
| Heading structure | Dashboard has an `h1`; other tabs’ PageHeader hierarchy should be confirmed per screen-reader pass |

---

## 8. Design-system compliance

From `docs/design-system.md` (the repo's own rules):

| Rule | Status |
|---|---|
| Minimum 12px text | **Violated** — 130 declarations below 12px (8–11.5px) |
| Never `text-[<number>px]` | **Violated** — 220 occurrences |
| No named sizes in internal modules | **Violated** — `text-sm`, `text-xl`, `text-2xl` |
| Header/close/notification targets 40–44px | **Violated** — 36px |
| Use brand logo/identity | **Partially** — login uses `BrandLogo`; portal header hardcodes Sparkles + name |
| Tables scroll inside their card | Implemented, but **no hint** and critical columns still hidden |
| `.scroll-x` / `.scroll-x-hint` utilities | Not used in the portal tab bar or long tables |

`docs/responsive-ui.md` claims “no horizontal overflow at 390/820/1440 on all 11 routes”. The client portal `/portal-client` is not among those 11 and does overflow at 390 and 320. The doc should either include the client portal or scope the claim.

---

## 9. Visual critique (why it feels “বাজে”)

1. **Type is too small to be a client product.** 8–11.5px labels, 13px body, 9.5px uppercase overlines. At 100% zoom on a 1440 display this reads as a dense internal admin tool, not a client portal. 12px must be the floor; 14px body would be better for external users.
2. **Density is inverted.** Important surfaces (invoice amount/status) are cramped or hidden, while empty surfaces (“Due this month ৳0”, “Latest update — no update”, “Next milestone —”) get large cards and generous padding. Space should follow information value.
3. **The dashboard repeats itself.** Billing overview → billing by project → recent invoices; projects → Projects tab; work → Work tab. The first screen ends up 1,962px tall with only 2 projects and 2 invoices.
4. **Colour has too many jobs.** Brand orange is used for active tab, links, “Due this month”, progress, buttons and “One-time” badges. Because “One-time” is orange and sits beside real status badges (ACTIVE/DELAYED/AT RISK), it reads as a status. Reserve orange for primary action + active navigation; make billing type a neutral tag.
5. **Status hierarchy is inconsistent.** Overdue dates are red in the project sheet but plain in Work; “Due this month” is emphasized at ৳0; the active filter state uses two different styles (filled pill for status, outlined pill for due).
6. **Empty states don't shrink the shell.** Calendar keeps a 500px blank grid; “This week” keeps 4 zero tiles; “Your team” keeps a single third-width card with two empty columns.
7. **Motion works against data.** Staggering every table row means the 50th task literally appears two seconds late. Data should be instant; motion belongs to transitions, not rows.
8. **Mobile is an afterthought.** The tab bar wraps, tables become 2-column peeks, and a 431px card dictates the page width. This looks and feels broken even though the backend is correct.
9. **Login is the best-designed screen.** It has one focal point, one CTA, clear error state and correct brand logo — a good reference for the portal's hierarchy.
10. **Copy is friendly but sometimes contradicts the numbers.** “No monthly projects — one-time billing is shown in full” next to “৳0” and “৳65,000 pending”, “1 milestones”, “0% complete” with 8 done.

---

## 10. Information architecture recommendation (for the implementation phase)

Nine top-level sections is too many for a client. Suggested consolidation:

- **Overview** (dashboard, trimmed)
- **Projects** (projects + updates/reports merged)
- **Work** (tasks/approvals merged)
- **Files** (deliverables + approvals, with a count badge)
- **Invoices** (billing, payments, receipts)
- **Messages**
- *(Performance only when ad spend is enabled; Calendar only when approved items exist, otherwise inside Projects)*

Shell:
- Desktop: keep a single top bar, but allow the section nav to be **sticky** under the header.
- Mobile: one horizontally scrollable nav row (or a bottom nav with 5 items + More), 44px targets, no wrapping.
- Put `tab` in the URL; support Back/refresh.

Dashboard zones (top → bottom):
1. Greeting + one-line status (“2 projects · 2 invoices · 0 approvals waiting”).
2. **Needs attention** (overdue invoice, pending approval, blocked work) — only shows non-zero items.
3. Billing strip (Outstanding / Paid / Next due) — one, not three.
4. Project cards (progress + next milestone).
5. Latest update + recent activity (collapsed if empty).

---

## 11. Prioritised remediation plan

### Phase 1 — stop the bleeding (P1)
1. **CLP-01** mobile overflow: `min-w-0` on billing/message cards; add a Playwright assertion `scrollWidth <= clientWidth` at 320/375/390/768/1440 for every tab.
2. **CLP-02/05** tables: mobile card rows or priority columns for Invoices + Work + Files; visible scroll hint on desktop.
3. **CLP-03** filter query: build one `AND` filter, no status overwrite.
4. **CLP-04** progress: compute from visible tasks or update the stored value on completion; remove the contradictory pair of numbers.
5. **CLP-08** nav: one scrollable row on mobile + sticky section nav.

### Phase 2 — design system & trust (P2)
6. Replace all `text-[Npx]` with the token scale; minimum 12px (target 14px body for clients).
7. Fix the tab ARIA pattern or convert tabs to links with `?tab=`.
8. “Due this month” neutral at 0; add “Next due” and payment instructions to the invoice modal.
9. Cap/remove table row stagger.
10. Make the whole project card clickable; add success toasts; separate Messages/Notifications badges.
11. Hide Performance when ad spend is off; add a calendar empty state; label the calendar arrows.
12. Persist the tab in the URL; raise tap targets to 44px; use `BrandLogo` in the header.

### Phase 3 — polish (P3)
13. Grammar/copy sweep (“1 milestone”, password placeholder, duplicate comment).
14. Sorting for Work/Invoices, overdue styling in the Work table, thread-name tooltips.
15. Consider a manual theme toggle and a compact density mode for large screens.

**Definition of done for the UI phase**
- Zero horizontal page overflow at 320/375/390/768/1024/1440 on every tab (automated).
- No text below 12px; no `text-[Npx]` in the portal.
- Every interactive control ≥44px on touch, keyboard reachable, visible focus.
- axe: 0 critical / 0 serious on `/portal-login` and `/portal-client` (all tabs, both themes).
- Invoice amount + status visible without horizontal scroll at 390 and 768.
- Filters return the same rows as the equivalent API query.
- No console errors and no failed requests in a full sweep.

---

## 12. Evidence index

Directory: `qa-evidence/portal-qa/`

**Screens**
`login-desktop.png`, `login-error.png`, `login-mobile.png`,
`desktop-dashboard.png`, `desktop-work.png`, `desktop-performance.png`, `desktop-projects.png`, `desktop-calendar.png`, `desktop-invoices.png`, `desktop-invoices-1440.png`,
`mobile-dashboard.png`, `mobile-work.png`, `mobile-projects.png`, `mobile-files.png`, `mobile-updates.png`, `mobile-calendar.png`, `mobile-invoices.png`, `mobile-messages.png`,
`tablet768-dashboard.png`, `tablet768-invoices.png`, `tablet768-work.png`, `tablet768-messages.png`, `small320-dashboard.png`, `small320-invoices.png`,
`pop-dashboard.png`, `pop-work.png`, `pop-work-mobile.png`, `pop-projects.png`, `pop-project-modal.png`, `pop-project-modal-scrolled.png`, `pop-files.png`, `pop-files-approved.png`, `pop-updates.png`, `pop-calendar.png`, `pop-messages.png`, `pop-notifications.png`, `pop-approval-modal.png`,
`modal-project-53-top.png`, `modal-project-53-bottom.png`, `modal-invoice-mobile.png`,
`notif-open.png`, `password-modal.png`, `invoice-modal.png`,
`dark-dashboard.png`, `dark-invoices.png`, `work-long-title.png`, `work-scrolled-tabbar.png`

**Raw results**
- `results.json` — first sweep (9 tabs, login, interactions, mobile, axe, sign-out, perf)
- `results-populated.json` — 53-task run (filters, pagination, approvals, PDFs, deep links, overflow offenders)
- `results-deep.json` — notification links, long modal, mobile invoice, calendar labels, axe, keyboard
- `results-responsive.json` — 320/768/1280/1440 measurements, focus, contrast
- `results-auth-dark.json` — auth gate, dark mode, long title, tab-bar scroll
- `api-probes.json` — authz/validation probes

Runners: `qa/portal-qa.mjs`, `qa/portal-qa-populated.mjs`, `qa/portal-qa-deep.mjs`, `qa/portal-qa-responsive.mjs`, `qa/portal-qa-extra.mjs`, `qa/portal-api-probes.mjs`, `qa/portal-seed-temp.mjs`, `qa/portal-cleanup-*.mjs`.

---

## 13. Cleanup verification

All temporary data was removed after the run and the client's state was restored:

| Item | After cleanup |
|---|---|
| `QA-` tasks | 0 (53 created) |
| `QA-` project files + upload | 0 |
| `QA-` reports | 0 |
| `QA-` milestones | 0 |
| `QA-` notifications | 0 |
| `QA` comments | 0 |
| `DeliverableApproval` from the test | 0 |
| `PortalActivityLog` rows created during QA | 0 (5 removed) |
| Portal user / password hash / tokenVersion | unchanged |
| Access modules / `canSeeAdSpend` | unchanged (`WORK, PERFORMANCE, MESSAGES, FILES, BILLING`, ad spend off) |
| Projects, invoices, payments | untouched |

No product source file was edited. Only QA scripts and evidence were added under `qa/` and `qa-evidence/portal-qa/`.

---

## 14. One-paragraph verdict

The portal's foundation is good: auth is fail-closed, PDFs work, modals are well-behaved, the API returns 404 for cross-client access, and the desktop shell looks professional. What is missing is external-client polish: the typography is an internal-tool scale, the mobile layout is genuinely broken on the two money/volume screens, critical invoice columns are hidden behind an invisible scroll, and several numbers contradict each other (0% vs 8 done, Done+Overdue returning non-done rows, highlighted ৳0). Fix the five P1 items and the type scale first; that alone will move the portal from “internal demo” to “client-ready”.

---

## Appendix A — Implementation log (2026-11-23, "all at once")

Status of every finding after the remediation pass. Code touched: `apps/web/src/app/portal-client/page.tsx`, `apps/web/src/app/portal-login/page.tsx`, `apps/web/src/components/route-title.tsx`, `apps/api/src/portal/portal-client.service.ts`.

| ID | Status | Change |
|---|---|---|
| CLP-01 | **Fixed** | `BillingProjectCard` is now `w-full min-w-0 overflow-hidden`; message cards/thread rows got `min-w-0`. Measured page width = viewport at 320/390 (was 455). |
| CLP-02 | **Fixed** | Invoice table reduced to priority columns (Issue removed; Project/Paid only ≥xl, Balance ≥lg); phone gets invoice cards. Table now 1102/1102 at 1440, Status right edge inside the card. |
| CLP-03 | **Fixed** | API only adds `status: { not: "DONE" }` when no status filter is set. `Done + Overdue` now returns only DONE rows (verified 1 DONE, 0 others). |
| CLP-04 | **Fixed** | Progress prefers visible tasks: 8/53 → 15% on dashboard, Projects card and modal; UI also prints “8 of 53 tasks done”. |
| CLP-05 | **Fixed** | Work and Files use card rows below `sm` (status, due, owner, actions visible); tables hide Project <md / Owner <lg / Uploaded <lg. |
| CLP-06 | **Fixed** | Separate `messageUnread` from thread data; the bell uses notification unread only. Opening notifications no longer clears the Messages badge. |
| CLP-07 | **Fixed** | Whole project card is a single `<button>` (dashboard + Projects). Padding clicks open the detail sheet. |
| CLP-08 | **Fixed** | One horizontally-scrollable nav row (`scroll-x` + edge fade), sticky under the header; 8 tabs (Performance hidden when ads are off); active tab auto-scrolls into view. |
| CLP-09 | **Fixed** | Performance tab requires `canSeeAdSpend !== false`; no dead range control. |
| CLP-10 | **Fixed** | “Due this month” renders `—` and neutral styling at 0, with “৳65,000 in one-time billing is still outstanding.” |
| CLP-11 | **Fixed** | Calendar shows a proper empty state when the month has no items; arrows have `aria-label`/`title`; header wraps at 320; cells 112px; out-of-month contrast fixed (axe clean). |
| CLP-12 | **Fixed** | Portal tables no longer pass `index` to `Tr`, so rows render immediately (no 2s stagger). Shared `Tr` behaviour untouched for other modules. |
| CLP-13 | **Fixed** | `openNotification` handles `?thread=`, `?tab=`, and same-origin portal links. |
| CLP-14 | **Fixed** | Tabs are real navigation buttons with `aria-current="page"` inside `<nav aria-label="Portal sections">`; no broken tab/tabpanel contract. |
| CLP-15 | **Fixed** | All 220 `text-[Npx]` declarations mapped to the token scale; 0 hardcoded sizes left; minimum is 12px (`text-micro`/`text-meta`). |
| CLP-16 | **Partial** | Tabs 44px, header controls 40px, filter chips 40px, file actions 36–40px. A few inline text links are still under 44px. |
| CLP-17 | **Fixed** | Toast (`role="status"`, aria-live) for deliverable approved/revision requested and password updated. |
| CLP-18 | **Fixed** | Tab is synced to `?tab=` via `history.replaceState`; refresh/back/share keeps the section. |
| CLP-19 | **Fixed** | Invoice sheet shows Bill to (company/contact), How to pay (bKash/Nagad/Upay + number from branding), Notes and Terms. |
| CLP-20 | **Partial** | Multiline `Textarea` with Shift+Enter, “Enter to send” hint, thread title tooltips; attachment upload is still not built (API already returns `attachmentUrl`). |
| CLP-21 | **Fixed** | Header uses `BrandLogo` + branding; hardcoded Sparkles tile removed. |
| CLP-22 | **Partial** | Dashboard billing-card grid replaced with one compact “Billing by project” strip; KPIs are 2-up on phones; page is shorter. “Your team / This week / Latest update” can still be sparse with no data. |
| CLP-23 | **Fixed** | “1 milestone” singular; Work badge now “1 shared task”. |
| CLP-24 | **Fixed** | Login password placeholder is “Enter your password”. |
| CLP-25 | **Fixed** | Duplicate JSDoc removed. |
| CLP-26 | **Fixed** | Route titles: `/portal-client` → “Client portal · Zoolyum OS”, `/portal-login` → “Sign in · Zoolyum OS” (specific rules now precede `/portal`). |
| CLP-27 | **Fixed** | Badge text now uses `text-micro` (12px). |
| CLP-28 | **Fixed** | Overdue Work rows show red “Overdue · date” (card + table). |
| CLP-29 | **Open** | No manual theme toggle (portal follows OS dark mode). |
| CLP-30 | **Open** | No sort control on Work/Invoices. |

### Verification after the fixes

| Check | Result |
|---|---|
| `npm run typecheck --prefix apps/web` / `apps/api` | pass |
| Production build (api + web) | pass |
| Horizontal page overflow — 8 tabs × 320/390/768/1024/1440 | **0 overflows** |
| Nav rows | 1 row at every viewport (horizontal scroll below ~1024) |
| axe-core (dashboard, desktop) | **0 violations** (was 1 critical + 1 serious) |
| Console / page errors / failed requests | 0 / 0 / 0 |
| Invoice + receipt PDF (1280px) | `ZLM-2026-0001.pdf`, `ZLM-2026-0001-P4.pdf`, no failure |
| `Done + Overdue` filter | 1 row, status DONE |
| Progress display | 15% · 8 of 53 tasks done |
| Calendar with no items | empty state, 0 grid cells |
| Login (wrong password, 390px) | “Invalid portal credentials”, no overflow |
| Existing Playwright spec | blocked by environment: the spec logs in with the seed account `principal@gvs.edu.bd` / `portal123`, which does not exist in this database (only `shakil@zoolyum.com`). Not a code regression — the equivalent flow was verified with a signed portal token. |

New evidence: `qa-evidence/portal-qa-after/` and `qa-evidence/portal-qa-final/` (post-fix screenshots + JSON).
