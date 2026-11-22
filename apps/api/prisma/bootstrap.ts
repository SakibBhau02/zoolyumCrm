/**
 * Production bootstrap.
 *
 * Creates ONLY the configuration a fresh install needs — roles, GL chart of
 * accounts, pipeline stages, settings, branding and one Owner login. It never
 * inserts demo leads/clients/invoices and never uses a known password.
 *
 * Usage:
 *   BOOTSTRAP_OWNER_EMAIL=you@company.com \
 *   BOOTSTRAP_OWNER_PASSWORD='a-long-random-password' \
 *   npx tsx prisma/bootstrap.ts
 *
 * Safe to re-run: every write is idempotent.
 */
import { PrismaClient, Prisma } from "@prisma/client";
import * as bcrypt from "bcryptjs";

const prisma = new PrismaClient();

const perm = (view: boolean, edit: boolean, approve: boolean): Prisma.JsonObject => ({ view, edit, approve });

const MODULES = (spec: Record<string, [boolean, boolean, boolean]>) =>
  Object.fromEntries(Object.entries(spec).map(([k, v]) => [k, perm(v[0], v[1], v[2])]));

const ROLES = [
  {
    name: "Owner",
    description: "Full visibility and control across every module",
    modulePermissions: MODULES({
      PULSE: [true, true, true], ACCOUNTS: [true, true, true], FLOW: [true, true, true],
      TASKS: [true, true, true], PEOPLE: [true, true, true], CAPITAL: [true, true, true],
      INSIGHT: [true, true, true], PORTAL: [true, true, true], CALENDAR: [true, true, true],
      CONTROL: [true, true, true],
    }),
  },
  {
    name: "Finance",
    description: "Money, invoices, expenses and financial reporting",
    modulePermissions: MODULES({
      PULSE: [false, false, false], ACCOUNTS: [true, false, false], FLOW: [true, false, false],
      TASKS: [true, false, false], PEOPLE: [true, false, false], CAPITAL: [true, true, true],
      INSIGHT: [true, false, false], PORTAL: [false, false, false], CALENDAR: [true, false, false],
      CONTROL: [false, false, false],
    }),
  },
  {
    name: "Sales/BD",
    description: "Leads, accounts and pipeline",
    modulePermissions: MODULES({
      PULSE: [true, true, true], ACCOUNTS: [true, true, false], FLOW: [true, false, false],
      TASKS: [true, false, false], PEOPLE: [false, false, false], CAPITAL: [false, false, false],
      INSIGHT: [true, false, false], PORTAL: [false, false, false], CALENDAR: [true, false, false],
      CONTROL: [false, false, false],
    }),
  },
  {
    name: "Project Manager",
    description: "Delivery, projects and tasks",
    modulePermissions: MODULES({
      PULSE: [true, false, false], ACCOUNTS: [true, true, false], FLOW: [true, true, true],
      TASKS: [true, true, false], PEOPLE: [true, false, false], CAPITAL: [true, false, false],
      INSIGHT: [true, false, false], PORTAL: [true, true, false], CALENDAR: [true, true, false],
      CONTROL: [false, false, false],
    }),
  },
  {
    name: "Team Member",
    description: "Own work, no company-wide visibility",
    modulePermissions: MODULES({
      PULSE: [false, false, false], ACCOUNTS: [false, false, false], FLOW: [true, false, false],
      TASKS: [true, true, false], PEOPLE: [true, false, false], CAPITAL: [false, false, false],
      INSIGHT: [false, false, false], PORTAL: [false, false, false], CALENDAR: [true, true, false],
      CONTROL: [false, false, false],
    }),
  },
  {
    name: "HR/Admin",
    description: "People, payroll and admin settings",
    modulePermissions: MODULES({
      PULSE: [false, false, false], ACCOUNTS: [false, false, false], FLOW: [false, false, false],
      TASKS: [false, false, false], PEOPLE: [true, true, true], CAPITAL: [true, false, false],
      INSIGHT: [false, false, false], PORTAL: [false, false, false], CALENDAR: [true, true, true],
      CONTROL: [true, true, false],
    }),
  },
];

const STAGES = [
  { name: "New", order: 0, slaDays: 2 },
  { name: "Contacted", order: 1, slaDays: 3 },
  { name: "Qualified", order: 2, slaDays: 4 },
  { name: "Proposal Sent", order: 3, slaDays: 5 },
  { name: "Negotiation", order: 4, slaDays: 7 },
  { name: "Won", order: 5, slaDays: 0 },
  { name: "Lost", order: 6, slaDays: 0 },
];

/**
 * Reference data the forms need. A production install never runs the demo
 * seed, so without these the HR leave form and the finance expense form open
 * with an empty dropdown. These are editable defaults, not demo records.
 */
const LEAVE_POLICIES: { leaveType: any; annualDays: number; description: string }[] = [
  { leaveType: "CASUAL", annualDays: 10, description: "Casual leave — planned short leave" },
  { leaveType: "SICK", annualDays: 14, description: "Sick leave — medical" },
  { leaveType: "EARNED", annualDays: 18, description: "Earned / annual leave" },
];

const EXPENSE_CATEGORIES: {
  key: string;
  name: string;
  glCode: string;
  subcategories: string[];
}[] = [
  { key: "AD_SPEND", name: "Ad Spend", glCode: "5000", subcategories: ["Meta Ads", "Google Ads", "TikTok Ads", "Boosted Posts", "Influencer Ads"] },
  { key: "FREELANCER", name: "Freelancer", glCode: "5010", subcategories: ["Copywriting", "Design", "Video Editing", "Motion Graphics", "Voice Over"] },
  { key: "PRODUCTION", name: "Production", glCode: "5020", subcategories: ["Camera & Equipment", "Studio Rent", "Crew", "Props & Sets", "Post Production"] },
  { key: "SALARY", name: "Salary & Benefits", glCode: "5030", subcategories: ["Salary", "Bonus", "Incentive", "PF & Gratuity", "Health Benefits"] },
  { key: "SOFTWARE", name: "Software & Subscriptions", glCode: "5040", subcategories: ["Adobe", "Meta Business Suite", "Google Workspace", "Project Tools", "Other SaaS"] },
  { key: "RENT", name: "Rent & Office", glCode: "5050", subcategories: ["Office Rent", "Office Supplies", "Furniture", "Maintenance", "Security"] },
  { key: "UTILITIES", name: "Utilities", glCode: "5060", subcategories: ["Electricity", "Internet", "Water", "Gas", "Mobile & SIM"] },
  { key: "MARKETING", name: "Marketing", glCode: "5070", subcategories: ["Events & Sponsorships", "Brand Collateral", "PR", "Giveaways"] },
  { key: "TRAVEL", name: "Travel", glCode: "5080", subcategories: ["Local Transport", "Accommodation", "Airfare", "Fuel", "Client Visits"] },
  { key: "BANK_CHARGE", name: "Bank Charges", glCode: "5090", subcategories: ["Transfer Fees", "Gateway Fees", "Account Maintenance", "Interest"] },
  { key: "PROFESSIONAL_FEES", name: "Professional Fees", glCode: "5100", subcategories: ["Legal", "Accounting", "Consulting", "Audit"] },
  { key: "MISC", name: "Miscellaneous", glCode: "5070", subcategories: ["Gifts & Client Relations", "Misc"] },
];

/**
 * Work-type catalog for deliverables. The deliverable form's second step and
 * every production report read this table, so a production install needs it
 * populated even though it never runs the demo seed. Rows are editable (and
 * retirable) from the deliverable screen — these are just sensible defaults.
 *
 * `defaultShootDays` is a planning hint; 0 means "no shoot needed".
 */
const DELIVERABLE_TYPES: {
  kind: any;
  name: string;
  slug: string;
  defaultChannel?: any;
  defaultShootDays?: number;
  unit?: string;
  sortOrder: number;
}[] = [
  // Graphic
  { kind: "GRAPHIC", name: "Social post — square (1:1)", slug: "social-post-square", defaultChannel: "SOCIAL", sortOrder: 10 },
  { kind: "GRAPHIC", name: "Social post — portrait (4:5)", slug: "social-post-portrait", defaultChannel: "SOCIAL", sortOrder: 11 },
  { kind: "GRAPHIC", name: "Story / Reel cover (9:16)", slug: "story-reel-cover", defaultChannel: "SOCIAL", sortOrder: 12 },
  { kind: "GRAPHIC", name: "Carousel", slug: "carousel", defaultChannel: "SOCIAL", sortOrder: 13 },
  { kind: "GRAPHIC", name: "Static ad creative", slug: "static-ad-creative", defaultChannel: "SOCIAL", sortOrder: 14 },
  { kind: "GRAPHIC", name: "Website hero / banner", slug: "web-banner-hero", defaultChannel: "WEBSITE", sortOrder: 20 },
  { kind: "GRAPHIC", name: "Landing page section", slug: "landing-page-section", defaultChannel: "WEBSITE", sortOrder: 21 },
  { kind: "GRAPHIC", name: "Infographic", slug: "infographic", defaultChannel: "WEBSITE", sortOrder: 22 },
  { kind: "GRAPHIC", name: "Print — flyer / poster", slug: "print-flyer-poster", defaultChannel: "PRINT", sortOrder: 30 },
  { kind: "GRAPHIC", name: "Packaging", slug: "packaging", defaultChannel: "PRINT", sortOrder: 31 },
  { kind: "GRAPHIC", name: "Logo / brand identity", slug: "logo-branding", defaultChannel: "INTERNAL", sortOrder: 40 },
  { kind: "GRAPHIC", name: "Presentation deck", slug: "presentation-deck", defaultChannel: "INTERNAL", sortOrder: 41 },

  // Video
  { kind: "VIDEO", name: "Short-form video (Reels / Shorts / TikTok)", slug: "short-form-video", defaultChannel: "SOCIAL", defaultShootDays: 1, sortOrder: 10 },
  { kind: "VIDEO", name: "Long-form video (YouTube)", slug: "long-form-video", defaultChannel: "SOCIAL", defaultShootDays: 1, sortOrder: 11 },
  { kind: "VIDEO", name: "Master / brand film", slug: "master-brand-film", defaultChannel: "WEBSITE", defaultShootDays: 2, sortOrder: 12 },
  { kind: "VIDEO", name: "Explainer / motion graphic", slug: "explainer-motion", defaultChannel: "WEBSITE", defaultShootDays: 0, sortOrder: 13 },
  { kind: "VIDEO", name: "Ad video (15–30s)", slug: "ad-video", defaultChannel: "SOCIAL", defaultShootDays: 1, sortOrder: 14 },
  { kind: "VIDEO", name: "Testimonial video", slug: "testimonial-video", defaultChannel: "SOCIAL", defaultShootDays: 1, sortOrder: 15 },
  { kind: "VIDEO", name: "Event coverage", slug: "event-coverage", defaultChannel: "SOCIAL", defaultShootDays: 1, sortOrder: 16 },
  { kind: "VIDEO", name: "Podcast video", slug: "podcast-video", defaultChannel: "SOCIAL", defaultShootDays: 1, sortOrder: 17 },
  { kind: "VIDEO", name: "Product demo", slug: "product-demo", defaultChannel: "WEBSITE", defaultShootDays: 1, sortOrder: 18 },

  // Photo
  { kind: "PHOTO", name: "Product photography", slug: "product-photography", defaultChannel: "WEBSITE", defaultShootDays: 1, sortOrder: 10 },
  { kind: "PHOTO", name: "Lifestyle / model shoot", slug: "lifestyle-photography", defaultChannel: "SOCIAL", defaultShootDays: 1, sortOrder: 11 },
  { kind: "PHOTO", name: "Event photography", slug: "event-photography", defaultChannel: "SOCIAL", defaultShootDays: 1, sortOrder: 12 },
  { kind: "PHOTO", name: "Corporate / team headshots", slug: "corporate-headshots", defaultChannel: "INTERNAL", defaultShootDays: 1, sortOrder: 13 },

  // Copy
  { kind: "COPY", name: "Social caption", slug: "social-caption", defaultChannel: "SOCIAL", unit: "post", sortOrder: 10 },
  { kind: "COPY", name: "Blog / article", slug: "blog-article", defaultChannel: "WEBSITE", unit: "article", sortOrder: 11 },
  { kind: "COPY", name: "Video script", slug: "video-script", defaultChannel: "INTERNAL", unit: "script", sortOrder: 12 },
  { kind: "COPY", name: "Ad copy", slug: "ad-copy", defaultChannel: "SOCIAL", unit: "ad", sortOrder: 13 },
  { kind: "COPY", name: "Email campaign", slug: "email-campaign", defaultChannel: "EMAIL", unit: "email", sortOrder: 14 },
];

const GL_ACCOUNTS: { code: string; name: string; category: any }[] = [
  { code: "1100", name: "Accounts Receivable", category: "ASSET" },
  { code: "1010", name: "Petty Cash", category: "ASSET" },
  { code: "1200", name: "Cash & Bank", category: "ASSET" },
  { code: "1250", name: "USD / FX Inventory", category: "ASSET" },
  { code: "1300", name: "Input VAT Receivable", category: "ASSET" },
  { code: "1400", name: "Prepaid Vendor Costs", category: "ASSET" },
  { code: "1500", name: "Fixed Assets — Cost", category: "ASSET" },
  { code: "1510", name: "Accumulated Depreciation", category: "ASSET" },
  { code: "1515", name: "Allowance for Doubtful Debts", category: "ASSET" },
  { code: "2000", name: "Accounts Payable", category: "LIABILITY" },
  { code: "2100", name: "VAT Payable", category: "LIABILITY" },
  { code: "2200", name: "TDS / VDS Payable", category: "LIABILITY" },
  { code: "2300", name: "USD Inventory Payable", category: "LIABILITY" },
  { code: "2400", name: "Customer Advances", category: "LIABILITY" },
  { code: "2500", name: "Deferred Revenue", category: "LIABILITY" },
  { code: "3000", name: "Retained Earnings", category: "LIABILITY" },
  { code: "4000", name: "Agency Revenue", category: "REVENUE" },
  { code: "4100", name: "Management Fees", category: "REVENUE" },
  { code: "4200", name: "Other Income", category: "REVENUE" },
  { code: "4300", name: "Discounts Allowed", category: "REVENUE" },
  { code: "4400", name: "FX Gain on Dollar Sales", category: "REVENUE" },
  { code: "4450", name: "Gain on Asset Disposal", category: "REVENUE" },
  { code: "4460", name: "Unrealized FX Gain", category: "REVENUE" },
  { code: "4470", name: "Realized FX Gain", category: "REVENUE" },
  { code: "5000", name: "Ad Spend", category: "DIRECT_COST" },
  { code: "5010", name: "Freelancer Payments", category: "DIRECT_COST" },
  { code: "5020", name: "Production Costs", category: "DIRECT_COST" },
  { code: "5030", name: "Salaries & Benefits", category: "OPEX" },
  { code: "5040", name: "Software & Subscriptions", category: "OPEX" },
  { code: "5050", name: "Rent & Office", category: "OPEX" },
  { code: "5060", name: "Utilities", category: "OPEX" },
  { code: "5070", name: "Marketing", category: "OPEX" },
  { code: "5080", name: "Travel", category: "OPEX" },
  { code: "5090", name: "Bank Charges", category: "OPEX" },
  { code: "5100", name: "Professional Fees", category: "OPEX" },
  { code: "6500", name: "Bad Debt", category: "OPEX" },
  { code: "6510", name: "Bad Debt Provision", category: "OPEX" },
  { code: "6600", name: "FX Loss on Dollar Sales", category: "OPEX" },
  { code: "6650", name: "Loss on Asset Disposal", category: "OPEX" },
  { code: "6660", name: "Unrealized FX Loss", category: "OPEX" },
  { code: "6670", name: "Realized FX Loss", category: "OPEX" },
  { code: "6700", name: "Depreciation Expense", category: "OPEX" },
];

async function main() {
  const email = (process.env.BOOTSTRAP_OWNER_EMAIL ?? "").trim().toLowerCase();
  const password = process.env.BOOTSTRAP_OWNER_PASSWORD ?? "";
  const name = (process.env.BOOTSTRAP_OWNER_NAME ?? "Owner").trim();

  if (!email || !password) {
    throw new Error(
      "BOOTSTRAP_OWNER_EMAIL and BOOTSTRAP_OWNER_PASSWORD are required.\n" +
        "Example: BOOTSTRAP_OWNER_EMAIL=you@company.com BOOTSTRAP_OWNER_PASSWORD='...' npm run bootstrap"
    );
  }
  if (password.length < 12) {
    throw new Error("BOOTSTRAP_OWNER_PASSWORD must be at least 12 characters");
  }

  console.log("Bootstrapping Zoolyum OS configuration…");

  // Roles (canonical module keys — see apps/api/src/common/module-keys.ts).
  for (const role of ROLES) {
    await prisma.role.upsert({
      where: { name: role.name },
      update: { description: role.description },
      create: role,
    });
  }
  console.log(`  roles: ${ROLES.length}`);

  const ownerRole = await prisma.role.findUnique({ where: { name: "Owner" } });
  if (!ownerRole) throw new Error("Owner role missing after upsert");

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    console.log(`  owner: ${email} already exists — left untouched`);
  } else {
    await prisma.user.create({
      data: {
        name,
        email,
        // Cost 12 for staff credentials (portal used 10 before the audit).
        passwordHash: await bcrypt.hash(password, 12),
        roleId: ownerRole.id,
        isActive: true,
      },
    });
    console.log(`  owner: ${email} created`);
  }

  await prisma.settings.upsert({ where: { id: "default" }, update: {}, create: { id: "default" } });
  await prisma.attendancePolicy.upsert({ where: { id: "default" }, update: {}, create: { id: "default" } });
  console.log("  settings + attendance policy ready");

  // Pipeline stages: upsert by name. A migration inserts "Qualified" on a
  // fresh database, so a "create only when the table is empty" check would
  // leave a production install with a single stage.
  let stagesCreated = 0;
  for (const stage of STAGES) {
    const found = await prisma.pipelineStage.findUnique({ where: { name: stage.name }, select: { id: true } });
    if (found) continue;
    // `order` is unique too; skip any slot an older migration already owns.
    let order = stage.order;
    while (await prisma.pipelineStage.findFirst({ where: { order }, select: { id: true } })) order++;
    await prisma.pipelineStage.create({ data: { ...stage, order } });
    stagesCreated++;
  }
  console.log(`  pipeline stages: ${stagesCreated} created, ${STAGES.length - stagesCreated} already present`);

  // Chart of accounts: the ledger refuses to post without these codes.
  let accountsCreated = 0;
  for (const acct of GL_ACCOUNTS) {
    const found = await prisma.account.findFirst({ where: { code: acct.code }, select: { id: true } });
    if (!found) {
      await prisma.account.create({ data: acct });
      accountsCreated++;
    }
  }
  console.log(`  GL accounts: ${accountsCreated} created, ${GL_ACCOUNTS.length - accountsCreated} already present`);

  // Leave quota table — balances and the leave form read it.
  let leaveCreated = 0;
  for (const policy of LEAVE_POLICIES) {
    const found = await prisma.leavePolicy.findUnique({ where: { leaveType: policy.leaveType }, select: { id: true } });
    if (found) continue;
    await prisma.leavePolicy.create({
      data: {
        leaveType: policy.leaveType,
        annualDays: new Prisma.Decimal(policy.annualDays),
        description: policy.description,
      },
    });
    leaveCreated++;
  }
  console.log(`  leave policies: ${leaveCreated} created, ${LEAVE_POLICIES.length - leaveCreated} already present`);

  // Expense categories mapped to the chart of accounts: the expense form and
  // the GL posting both look them up by key.
  let categoriesCreated = 0;
  for (const cat of EXPENSE_CATEGORIES) {
    const found = await prisma.expenseCategoryDef.findUnique({ where: { key: cat.key }, select: { id: true } });
    if (found) continue;
    const account = await prisma.account.findFirst({ where: { code: cat.glCode }, select: { id: true } });
    await prisma.expenseCategoryDef.create({
      data: {
        key: cat.key,
        name: cat.name,
        accountId: account?.id ?? null,
        subcategories: cat.subcategories,
      },
    });
    categoriesCreated++;
  }
  console.log(`  expense categories: ${categoriesCreated} created, ${EXPENSE_CATEGORIES.length - categoriesCreated} already present`);

  // Work-type catalog for deliverables — the second step of the deliverable
  // form and every production report read it. Upsert by slug so a renamed
  // label does not create a duplicate, and never overwrite a retired row.
  let typesCreated = 0;
  for (const type of DELIVERABLE_TYPES) {
    const found = await prisma.deliverableType.findUnique({ where: { slug: type.slug }, select: { id: true } });
    if (found) continue;
    await prisma.deliverableType.create({
      data: {
        kind: type.kind,
        name: type.name,
        slug: type.slug,
        defaultChannel: type.defaultChannel ?? null,
        defaultShootDays: type.defaultShootDays ?? null,
        unit: type.unit ?? "piece",
        sortOrder: type.sortOrder,
      },
    });
    typesCreated++;
  }
  console.log(`  deliverable types: ${typesCreated} created, ${DELIVERABLE_TYPES.length - typesCreated} already present`);

  // Insight defaults (report presets, sync window, alert thresholds).
  await prisma.insightSettings.upsert({ where: { id: "default" }, update: {}, create: { id: "default" } });

  // Fiscal calendar: without period rows every date is treated as OPEN, so the
  // close control silently does nothing. Create the current year up front.
  const year = new Date().getUTCFullYear();
  let periodsCreated = 0;
  for (let m = 0; m < 12; m++) {
    const startDate = new Date(Date.UTC(year, m, 1));
    const endDate = new Date(Date.UTC(year, m + 1, 0));
    const clash = await prisma.fiscalPeriod.findFirst({ where: { startDate, endDate }, select: { id: true } });
    if (clash) continue;
    await prisma.fiscalPeriod.create({
      data: {
        name: startDate.toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }),
        periodType: "MONTH",
        startDate,
        endDate,
      },
    });
    periodsCreated++;
  }
  console.log(`  fiscal periods: ${periodsCreated} created for ${year}`);

  if ((await prisma.brandingConfig.count()) === 0) {
    await prisma.brandingConfig.create({
      data: { appName: "Zoolyum OS", defaultCurrency: "BDT", invoiceNumberingFormat: "ZLM-{year}-{seq}" },
    });
    console.log("  branding: default created");
  }

  console.log("\nBootstrap complete. Sign in with the owner email you provided.");
}

main()
  .catch((e) => {
    console.error(`\nBootstrap failed: ${e?.message ?? e}`);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
