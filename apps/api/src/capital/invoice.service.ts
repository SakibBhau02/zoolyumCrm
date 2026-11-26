import { BadRequestException, Injectable, NotFoundException, OnApplicationBootstrap } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";
import { InvoiceStatus, RevenueTag } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { CacheService } from "../cache/cache.service";
import { NotificationsService } from "../notifications/notifications.service";
import { getBrandingConfig, getSignerSnapshot } from "../common/branding";
import { LedgerService, CapitalDb } from "./ledger.service";
import { ReportingService } from "./reporting.service";
import { WhatsappTriggersService } from "../whatsapp/whatsapp-triggers.service";
import { ACTIVE_STATUSES, INVOICE_CREDIT_INCLUDE, POSTABLE_STATUSES, RECEIPT_PAYMENT_FILTER, invoiceTotals, invalidateFinance, logAudit, notifyRole, startOfTodayUtc, toBdt } from "./finance-kernel";
import { AccountsService } from "../accounts/accounts.service";

@Injectable()
export class InvoiceService implements OnApplicationBootstrap {
  private lastOverdueSync = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
    private readonly notifications: NotificationsService,
    private readonly ledger: LedgerService,
    private readonly reporting: ReportingService,
    private readonly wa: WhatsappTriggersService,
    private readonly accounts: AccountsService
  ) {}


  /**
   * Status must always agree with money + dates:
   *   fully paid → PAID, partly paid → PARTIALLY_PAID, past due → OVERDUE.
   * Previously nothing ever wrote OVERDUE, so capital reports, dashboards and
   * the client health score all read 0 overdue while invoices sat unpaid.
   */
  private async recomputeInvoiceStatus(invoiceId: string) {
    const inv = await this.prisma.invoice.findUnique({ where: { id: invoiceId }, include: { lineItems: true, payments: true, ...INVOICE_CREDIT_INCLUDE } });
    if (!inv) return;
    const t = invoiceTotals(inv);
    if (inv.status === "DRAFT" || inv.status === "CANCELLED" || inv.status === "VOID") return;
    const today = startOfTodayUtc();
    const pastDue = !!inv.dueDate && new Date(inv.dueDate).getTime() < today.getTime();
    const settled = t.paid + t.credits >= t.grand;
    const status =
      settled && t.grand > 0 ? "PAID"
      : t.paid > 0 ? "PARTIALLY_PAID"
      : pastDue ? "OVERDUE"
      : (["PAID", "PARTIALLY_PAID", "OVERDUE"].includes(inv.status) ? "SENT" : inv.status);
    if (status !== inv.status) await this.prisma.invoice.update({ where: { id: invoiceId }, data: { status } });
    return { total: t.grand, paid: t.paid, credits: t.credits };
  }

  /**
   * Overdue reconciliation belongs on a clock, not on the read path.
   *
   * It used to run inline in `GET /capital/invoices` *and* inside the cached
   * page computation: two `UPDATE … FROM`-style sweeps over the invoice table
   * sat in front of every list render, and whenever a row flipped status the
   * helper wiped the whole finance cache — including the entry currently being
   * computed. A sweep every ten minutes keeps the badges equally honest (they
   * are day-granular, not second-granular) at zero cost to readers.
   */
  async onApplicationBootstrap() {
    await this.syncOverdueStatuses(true).catch(() => {});
  }

  @Cron("*/10 * * * *")
  async overdueSweep() {
    await this.syncOverdueStatuses(true).catch(() => {});
  }

  /**
   * Bulk date→status reconciliation (daily cron + throttled on read).
   * Returns how many rows moved so callers can invalidate caches.
   */
  async syncOverdueStatuses(force = false) {
    const now = Date.now();
    if (!force && now - this.lastOverdueSync < 60_000) return { skipped: true, toOverdue: 0, toSent: 0 };
    this.lastOverdueSync = now;
    // DATE columns compare in UTC; use the local calendar day expressed as UTC
    // midnight so "due yesterday" is overdue today (see startOfTodayUtc).
    const today = startOfTodayUtc();
    const [toOverdue, toSent] = await Promise.all([
      this.prisma.invoice.updateMany({
        where: { status: { in: ["SENT", "VIEWED"] }, dueDate: { lt: today } },
        data: { status: "OVERDUE" },
      }),
      this.prisma.invoice.updateMany({
        where: { status: "OVERDUE", OR: [{ dueDate: null }, { dueDate: { gte: today } }] },
        data: { status: "SENT" },
      }),
    ]);
    if (toOverdue.count || toSent.count) await invalidateFinance(this.cache);
    return { toOverdue: toOverdue.count, toSent: toSent.count };
  }

  /** Health depends on overdue invoices — refresh the client after money moves. */
  private async refreshClientHealth(clientId?: string | null) {
    if (!clientId) return;
    await this.accounts.recomputeHealth(clientId).catch(() => {});
  }


  /**
   * Park money received above the invoice total in a real liability.
   *
   * The old version only wrote a `CreditBalance` memo row: the excess stayed as
   * a negative receivable (AR understated, no liability anywhere, invisible on
   * the client record), and every extra payment created another duplicate row.
   * Now the excess moves AR → Customer Advances (2400) and the journal is
   * re-posted from scratch on every call, so it is idempotent.
   */
  private async applyOverpayment(invoice: any, db: CapitalDb = this.prisma, actorId?: string) {
    if (!invoice?.invoiceNumber) return;
    const t = invoiceTotals(invoice);
    const excess = Math.round((t.paid + t.credits - t.grand) * 100) / 100;
    const marker = `Overpayment on ${invoice.invoiceNumber}`;

    // Always clear the previous advance posting before recomputing: a deleted
    // payment or a later credit note can wipe the excess out entirely.
    await this.ledger.reverseGL(invoice.id, actorId, db, ["OVERPAYMENT"]);
    const existing = await db.creditBalance.findMany({ where: { clientId: invoice.clientId, source: marker } });

    if (excess <= 0) {
      if (existing.length) await db.creditBalance.deleteMany({ where: { id: { in: existing.map((e) => e.id) } } });
      return;
    }
    if (existing.length) {
      await db.creditBalance.update({ where: { id: existing[0].id }, data: { amount: excess } });
      if (existing.length > 1) await db.creditBalance.deleteMany({ where: { id: { in: existing.slice(1).map((e) => e.id) } } });
    } else {
      await db.creditBalance.create({
        data: { clientId: invoice.clientId, amount: excess, currency: invoice.currency, source: marker },
      });
    }
    const [acctAR, acctAdvance] = await Promise.all([
      this.ledger.accountByCode("1100", db),
      this.ledger.ensureAccount("2400", "Customer Advances", "LIABILITY", db),
    ]);
    const bdt = toBdt(excess, invoice);
    await this.ledger.postGL(
      "OVERPAYMENT",
      `${invoice.invoiceNumber} / client advance`,
      startOfTodayUtc(),
      invoice.id,
      "Client overpayment held as an advance",
      [
        { accountId: acctAR.id, debit: bdt, credit: 0, memo: marker },
        { accountId: acctAdvance.id, debit: 0, credit: bdt, memo: marker },
      ],
      actorId,
      db
    );
  }

  // ── Project billing sync ─────────────────────────────────────────────


  async syncProjectBilling(projectId: string | null | undefined) {
    if (!projectId) return;
    const invoices = await this.prisma.invoice.findMany({
      where: { projectId, status: { in: ACTIVE_STATUSES as InvoiceStatus[] } },
      include: { lineItems: true, payments: true, ...INVOICE_CREDIT_INCLUDE },
    });
    const totalBilled = invoices.reduce((s, i) => s + invoiceTotals(i).grandBdt, 0);
    const outstanding = invoices.reduce((s, i) => s + invoiceTotals(i).balanceBdt, 0);
    const paymentStatus = totalBilled === 0 ? "PENDING" : outstanding <= 0 ? "PAID" : "PARTIAL";
    await this.prisma.project
      .update({ where: { id: projectId }, data: { totalBilled: Math.round(totalBilled * 100) / 100, paymentStatus } })
      .catch(() => {});
  }

  // ── Bank account ledger ──────────────────────────────────────────────


  async invoices(query: { status?: string; clientId?: string; q?: string; limit?: string }) {
    // OVERDUE badges are refreshed by `overdueSweep` (every 10 min), not here.
    const take = Math.min(500, Math.max(1, Number(query.limit) || 200));
    return this.prisma.invoice.findMany({
      where: {
        ...(query.status ? { status: query.status as InvoiceStatus } : {}),
        ...(query.clientId ? { clientId: query.clientId } : {}),
        ...(query.q ? { OR: [{ invoiceNumber: { contains: query.q, mode: "insensitive" } }, { client: { companyName: { contains: query.q, mode: "insensitive" } } }] } : {}),
      },
      include: {
        client: { select: { id: true, companyName: true } },
        project: { select: { id: true, name: true } },
        // The list only needs the money, never the line descriptions; detail
        // comes from /capital/invoices/:id.
        lineItems: { select: { amount: true, revenueTag: true } },
        // `type` is required: refunds must subtract from the paid amount.
        payments: { select: { id: true, amount: true, type: true, paymentMethod: true, paymentDate: true } },
        ...INVOICE_CREDIT_INCLUDE,
      },
      orderBy: { issueDate: "desc" },
      // Safety cap: the invoice table is the heaviest list in the product.
      take,
    });
  }


  /**
   * Server-side listed view for the invoice table.
   *
   * The table previously fetched every invoice and filtered/sliced in the
   * browser, which stops working at a few hundred rows (payload + DOM). Here
   * the row filters, the aggregates and the page slice all happen server-side,
   * so the client only ever receives one page plus the numbers it displays.
   *
   * Note: balance-based predicates (`quick`, min/max) are applied after the
   * query because `balance` is derived (grand − paid), not a column. The DB
   * query itself is still narrowed by status / client / text search.
   */
  async invoicesPage(query: {
    page?: string;
    pageSize?: string;
    status?: string;
    clientId?: string;
    q?: string;
    quick?: string;
    min?: string;
    max?: string;
  }) {
    // Every keystroke in the invoice search used to re-read the whole invoice
    // book (line items + payments + credit notes) to compute chips and totals.
    // A 20s query-keyed cache keeps the numbers identical while removing the
    // repeat reads; writes invalidate `capital:invoices*` immediately.
    return this.cache.wrapQuery("capital:invoices", query, 20, () => this.computeInvoicesPage(query));
  }

  private async computeInvoicesPage(query: {
    page?: string;
    pageSize?: string;
    status?: string;
    clientId?: string;
    q?: string;
    quick?: string;
    min?: string;
    max?: string;
  }) {
    const pageSize = Math.min(Math.max(Number(query.pageSize) || 12, 1), 100);
    const page = Math.max(Number(query.page) || 1, 1);

    const all = await this.prisma.invoice.findMany({
      where: {
        ...(query.status ? { status: query.status as InvoiceStatus } : {}),
        ...(query.clientId ? { clientId: query.clientId } : {}),
        ...(query.q
          ? {
              OR: [
                { invoiceNumber: { contains: query.q, mode: "insensitive" } },
                { client: { companyName: { contains: query.q, mode: "insensitive" } } },
              ],
            }
          : {}),
      },
      include: {
        client: { select: { id: true, companyName: true } },
        project: { select: { id: true, name: true } },
        lineItems: true,
        payments: { select: { id: true, amount: true, type: true, paymentMethod: true, paymentDate: true } },
        ...INVOICE_CREDIT_INCLUDE,
      },
      orderBy: { issueDate: "desc" },
    });

    const midnight = startOfTodayUtc();
    const in7 = new Date(midnight.getTime() + 7 * 86400000);
    const live = (inv: any) => !["DRAFT", "CANCELLED", "VOID"].includes(inv.status);
    const isOverdueRow = (inv: any) => {
      const t = invoiceTotals(inv);
      return live(inv) && t.balance > 0 && inv.dueDate && new Date(inv.dueDate) < midnight;
    };
    const isDue7 = (inv: any) => {
      const t = invoiceTotals(inv);
      const d = inv.dueDate ? new Date(inv.dueDate) : null;
      return live(inv) && t.balance > 0 && d && d >= midnight && d <= in7;
    };

    // Chip counts and headline values come from the unfiltered set so the
    // chips stay meaningful while you are inside one of them.
    const counts = {
      all: all.length,
      overdue: all.filter(isOverdueRow).length,
      due7: all.filter(isDue7).length,
      draft: all.filter((i) => i.status === "DRAFT").length,
      paid: all.filter((i) => i.status === "PAID").length,
    };
    const values = {
      overdue: all.filter(isOverdueRow).reduce((s, i) => s + invoiceTotals(i).balanceBdt, 0),
      due7: all.filter(isDue7).reduce((s, i) => s + invoiceTotals(i).balanceBdt, 0),
      draft: all.filter((i) => i.status === "DRAFT").reduce((s, i) => s + invoiceTotals(i).grandBdt, 0),
    };

    const lo = query.min === undefined || query.min === "" ? null : Number(query.min);
    const hi = query.max === undefined || query.max === "" ? null : Number(query.max);
    const filtered = all.filter((inv) => {
      const t = invoiceTotals(inv);
      if (query.quick === "overdue" && !isOverdueRow(inv)) return false;
      if (query.quick === "due7" && !isDue7(inv)) return false;
      if (query.quick === "draft" && inv.status !== "DRAFT") return false;
      if (query.quick === "paid" && inv.status !== "PAID") return false;
      if (lo != null && t.grandBdt < lo) return false;
      if (hi != null && t.grandBdt > hi) return false;
      return true;
    });

    const sums = filtered.reduce(
      (acc, inv) => {
        const t = invoiceTotals(inv);
        if (inv.status === "DRAFT") {
          acc.drafts += 1;
          acc.draftValue += t.grandBdt;
          return acc;
        }
        if (!live(inv)) return acc;
        acc.billed += t.grandBdt;
        acc.paid += t.paidBdt;
        acc.due += t.balanceBdt;
        return acc;
      },
      { billed: 0, paid: 0, due: 0, drafts: 0, draftValue: 0 }
    );

    const total = filtered.length;
    const pages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(page, pages);
    const items = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

    return { items, total, page: safePage, pageSize, pages, sums, counts, values };
  }

  async invoiceDetail(id: string) {
    const inv = await this.prisma.invoice.findUnique({
      where: { id },
      include: {
        client: { select: { id: true, companyName: true, contacts: { select: { id: true, name: true, email: true, phone: true } } } },
        project: { select: { id: true, name: true } },
        lineItems: true,
        installments: { orderBy: { sequence: "asc" } },
        payments: { include: { recordedBy: { select: { name: true } }, installment: { select: { sequence: true } } }, orderBy: { paymentDate: "desc" } },
        creditNotes: { orderBy: { date: "desc" }, include: { createdBy: { select: { name: true } } } },
        reminders: { orderBy: { sentAt: "desc" } },
      },
    });
    if (!inv) throw new NotFoundException("Invoice not found");
    // Self-heal: payment status must always agree with actual payments + dates.
    await this.recomputeInvoiceStatus(id);
    const fresh = await this.prisma.invoice.findUnique({ where: { id }, select: { status: true } });
    if (fresh && fresh.status !== inv.status) (inv as any).status = fresh.status;
    // Chronological receipt serials (earliest payment = 1, stable ties) —
    // every consumer (detail modal, portal, PDFs) numbers from this.
    const chrono = [...(inv.payments ?? [])].sort((a: any, b: any) =>
      +new Date(a.paymentDate) - +new Date(b.paymentDate) ||
      +new Date(a.createdAt ?? 0) - +new Date(b.createdAt ?? 0) ||
      String(a.id).localeCompare(String(b.id)));
    (inv as any).payments = (inv.payments ?? []).map((p: any) => ({
      ...p,
      serial: chrono.findIndex((x: any) => x.id === p.id) + 1,
    }));
    // Where the client can actually send the money: the invoice's own payment
    // details are preferred, but the workspace's "Pay via" accounts are what
    // the print view and PDF list.
    (inv as any).paymentAccounts = await this.paymentAccounts();
    return inv;
  }

  /** Active bank / MFS accounts that should be offered on invoices. */
  async paymentAccounts() {
    return this.prisma.bankAccount
      .findMany({
        // Cash is not something a client can remit to, so it never belongs in a
        // "pay via" box even when the ledger account itself is active.
        where: { isActive: true, showOnInvoice: true, accountType: { not: "CASH" } },
        select: {
          id: true, accountName: true, accountType: true, accountHolder: true,
          bankName: true, accountNumber: true, branch: true, routingNumber: true,
          currency: true, isPrimary: true,
        },
        orderBy: [{ isPrimary: "desc" }, { accountType: "asc" }, { accountName: "asc" }],
      })
      .catch(() => []);
  }

  /**
   * Running project balance for an invoice (one-time projects only).
   * Answers: project value? paid so far? due now? plus per-invoice
   * breakdown and payment history for the client-facing statement.
   */
  async projectBalance(invoiceId: string) {
    const inv = await this.prisma.invoice.findUnique({ where: { id: invoiceId }, select: { id: true, projectId: true } });
    if (!inv) throw new NotFoundException("Invoice not found");
    if (!inv.projectId) return { project: null, reason: "NO_PROJECT" };
    const fin = await this.reporting.projectFinance(inv.projectId);
    if (fin.project.billingType !== "ONE_TIME") return { project: fin.project, reason: "RECURRING" };
    const value = Math.round(Number(fin.project.budgetAmount ?? fin.totalInvoiced) * 100) / 100;
    const paid = Math.round(fin.collected * 100) / 100;
    return {
      project: fin.project,
      value,
      totalInvoiced: Math.round(fin.totalInvoiced * 100) / 100,
      paid,
      due: Math.round(Math.max(value - paid, 0) * 100) / 100,
      advance: Math.round(Math.max(paid - value, 0) * 100) / 100,
      invoices: fin.invoices,
      payments: fin.payments,
    };
  }

  // ── Invoice reminders (log-first; delivery via notification center) ────


  async listReminders(invoiceId: string) {
    return this.prisma.invoiceReminder.findMany({ where: { invoiceId }, orderBy: { sentAt: "desc" } });
  }


  async logReminder(invoiceId: string, body: { type: string; channel?: string; recipientEmail?: string; recipientName?: string; subject?: string; notes?: string }, actorId?: string) {
    const inv = await this.prisma.invoice.findUnique({
      where: { id: invoiceId },
      include: { client: { select: { companyName: true, contacts: { select: { name: true, email: true } } } }, lineItems: true, payments: true },
    });
    if (!inv) throw new NotFoundException("Invoice not found");
    const t = invoiceTotals(inv);
    const primary = inv.client.contacts[0];
    const reminder = await this.prisma.invoiceReminder.create({
      data: {
        invoiceId,
        type: body.type,
        channel: body.channel ?? "system",
        recipientEmail: body.recipientEmail ?? primary?.email ?? undefined,
        recipientName: body.recipientName ?? primary?.name ?? inv.client.companyName,
        subject: body.subject ?? `Payment reminder — ${inv.invoiceNumber} (${t.balance.toLocaleString()} due)`,
        notes: body.notes,
        sentById: actorId,
      },
    });
    try {
      await this.notifications.notifyRole(
        "Finance",
        "INVOICE_REMINDER",
        `Reminder sent — ${inv.invoiceNumber}`,
        `${body.type} reminder logged for ${inv.client.companyName} (${inv.invoiceNumber}). Balance ৳${t.balance.toLocaleString()}.`,
        `/capital/invoices?inv=${invoiceId}`,
        actorId
      );
    } catch {}
    await logAudit(this.prisma, "Invoice", invoiceId, "reminder_logged", { type: body.type, channel: reminder.channel }, actorId);
    return reminder;
  }

  /** Undo a reminder that was logged by mistake (dashboard Undo toast). */
  async deleteReminder(invoiceId: string, reminderId: string) {
    const row = await this.prisma.invoiceReminder.findUnique({ where: { id: reminderId } });
    if (!row || row.invoiceId !== invoiceId) {
      throw new NotFoundException("Reminder not found");
    }
    await this.prisma.invoiceReminder.delete({ where: { id: reminderId } });
    return { ok: true };
  }


  async nextInvoiceNumberPreview() {
    return { invoiceNumber: await this.ledger.nextInvoiceNumber() };
  }


  /**
   * An invoice may only bill the client that owns the project. Without this,
   * an invoice could sit on client A's account while inflating client B's
   * project finance (and the two modules then disagree).
   */
  private async resolveBillingTarget(clientId?: string | null, projectId?: string | null) {
    if (!projectId) {
      if (!clientId) throw new BadRequestException("clientId is required");
      return { clientId, projectId: null as string | null };
    }
    const project = await this.prisma.project
      .findUnique({ where: { id: projectId }, select: { id: true, clientId: true, name: true } })
      .catch(() => null);
    if (!project) throw new NotFoundException("Project not found");
    if (clientId && clientId !== project.clientId) {
      throw new BadRequestException(
        `Project "${project.name}" belongs to another client — an invoice can only bill the project's own client.`
      );
    }
    return { clientId: project.clientId, projectId: project.id };
  }

  /**
   * One canonical line validator for create AND update.
   *
   * Update used to write `unitPrice` straight through with no checks, so a
   * negative rate produced negative revenue that was then posted to the GL.
   * `amount` and `unitPrice` were also interpreted differently by create vs
   * update: a caller sending `{amount, quantity}` created N× the intended
   * total. Everything now funnels through this method.
   */
  private normalizeLines(raw: any[]) {
    if (!Array.isArray(raw) || raw.length === 0) {
      throw new BadRequestException("An invoice needs at least one line item");
    }
    return raw.map((l, index) => {
      const description = String(l?.description ?? "").trim();
      if (!description) throw new BadRequestException(`Line ${index + 1} needs a description`);
      const quantity = Number(l?.quantity ?? 1);
      // `amount` from older clients is a line total; treat it as such.
      const unitPrice = Number(
        l?.unitPrice ?? (l?.amount != null ? Number(l.amount) / (quantity || 1) : NaN)
      );
      if (!Number.isFinite(unitPrice) || unitPrice < 0) {
        throw new BadRequestException(`Line ${index + 1}: rate cannot be negative`);
      }
      if (!Number.isFinite(quantity) || quantity <= 0) {
        throw new BadRequestException(`Line ${index + 1}: quantity must be greater than zero`);
      }
      return {
        description,
        quantity,
        unitPrice,
        amount: Math.round(unitPrice * quantity * 100) / 100,
        revenueTag: (l?.revenueTag as RevenueTag) ?? "AGENCY_REVENUE",
        // Links the line back to the pass-through expense it re-bills. Without
        // this the field could never be written through the API, so the
        // "billable expense → invoice" flow did not exist in practice.
        ...(l?.linkedExpenseId ? { linkedExpenseId: String(l.linkedExpenseId) } : {}),
      };
    });
  }

  /** Is the invoice-approval workflow switched on for this workspace? */
  private async invoiceApprovalRequired(): Promise<boolean> {
    const settings = await this.prisma.settings
      .findFirst({ select: { financeConfig: true } })
      .catch(() => null);
    return Boolean((settings?.financeConfig as any)?.invoiceApprovalRequired);
  }

  /**
   * Approve a pending invoice. If it was already issued it posts the journal
   * now, because the receivable only becomes real at approval.
   */
  async approveInvoice(id: string, actorId?: string) {
    const invoice = await this.prisma.invoice.findUnique({
      where: { id },
      include: { lineItems: true, payments: true, ...INVOICE_CREDIT_INCLUDE },
    });
    if (!invoice) throw new NotFoundException("Invoice not found");
    if (invoice.approvalStatus === "APPROVED") return invoice;
    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.invoice.update({
        where: { id },
        data: { approvalStatus: "APPROVED", approvedById: actorId ?? null, approvedAt: new Date(), rejectionNote: null },
        include: { lineItems: true, payments: true, ...INVOICE_CREDIT_INCLUDE },
      });
      const live = await tx.journalEntry.findFirst({ where: { sourceId: id, entryType: "INVOICE", reversedEntryId: null } });
      if (!live && POSTABLE_STATUSES.includes(updated.status)) await this.ledger.postInvoiceGL(updated, actorId, tx);
      await logAudit(tx, "Invoice", id, "approved", { invoiceNumber: invoice.invoiceNumber }, actorId);
    }, { timeout: 15000 });
    await invalidateFinance(this.cache);
    await this.syncProjectBilling(invoice.projectId);
    return this.prisma.invoice.findUnique({ where: { id } });
  }

  /** Reject a pending invoice — nothing may post to the ledger. */
  async rejectInvoice(id: string, body: any, actorId?: string) {
    const invoice = await this.prisma.invoice.findUnique({ where: { id }, select: { id: true, invoiceNumber: true } });
    if (!invoice) throw new NotFoundException("Invoice not found");
    await this.prisma.$transaction(async (tx) => {
      await this.ledger.reverseGL(id, actorId, tx, ["INVOICE"]);
      await tx.invoice.update({
        where: { id },
        data: { approvalStatus: "REJECTED", rejectionNote: body?.note ?? null, status: "DRAFT" },
      });
      await logAudit(tx, "Invoice", id, "rejected", { invoiceNumber: invoice.invoiceNumber, note: body?.note ?? null }, actorId);
    }, { timeout: 15000 });
    await invalidateFinance(this.cache);
    return { ok: true };
  }

  /** Rates that feed tax/discount math must be finite and within 0–100 %. */
  private assertRates(body: any) {    for (const key of ["taxRate", "discountRate"] as const) {
      const raw = body?.[key];
      if (raw === undefined || raw === null || raw === "") continue;
      const n = Number(raw);
      if (!Number.isFinite(n) || n < 0 || n > 100) {
        throw new BadRequestException(`${key} must be between 0 and 100`);
      }
    }
    for (const key of ["shippingFee", "discountAmount"] as const) {
      const raw = body?.[key];
      if (raw === undefined || raw === null || raw === "") continue;
      const n = Number(raw);
      if (!Number.isFinite(n) || n < 0) throw new BadRequestException(`${key} cannot be negative`);
    }
    if (body?.exchangeRate !== undefined && body?.exchangeRate !== null && body?.exchangeRate !== "") {
      const n = Number(body.exchangeRate);
      if (!Number.isFinite(n) || n <= 0) throw new BadRequestException("exchangeRate must be greater than zero");
    }
  }

  async createInvoice(body: any, createdById?: string) {
    // Money validation before anything touches the ledger: a negative rate or an
    // empty line list would create an invoice whose totals are meaningless.
    this.assertRates(body);
    const rawLines = body.lines ?? body.lineItems;
    const lines = this.normalizeLines(rawLines);
    const currency = body.currency ?? "BDT";
    // A missing rate must never default to 1 for a foreign invoice: that books
    // USD 100 as ৳100 and silently understates revenue by the whole FX factor.
    const rawRate = body.exchangeRate;
    const hasRate = rawRate !== undefined && rawRate !== null && rawRate !== "";
    const exchangeRate = hasRate ? Number(rawRate) : currency === "BDT" ? 1 : NaN;
    if (!Number.isFinite(exchangeRate) || exchangeRate <= 0) {
      throw new BadRequestException(
        currency === "BDT"
          ? "exchangeRate must be greater than zero"
          : `An exchange rate is required for ${currency} invoices`
      );
    }
    const target = await this.resolveBillingTarget(body.clientId, body.projectId);
    // Freeze the signature on this document. Later uploads only affect invoices
    // created after them; this one keeps the signer the customer was shown.
    const signer = await getSignerSnapshot(this.prisma);
    const client = await this.prisma.client
      .findUnique({
        where: { id: target.clientId },
        select: { id: true, companyName: true, creditLimit: true, creditHold: true },
      })
      .catch(() => null);
    if (!client) throw new NotFoundException("Client not found");
    body = { ...body, clientId: target.clientId, projectId: target.projectId };
    // ── Credit control ────────────────────────────────────────────────
    const requestedStatus = body.status ?? "DRAFT";
    if (POSTABLE_STATUSES.includes(requestedStatus)) {
      if (client.creditHold) {
        throw new BadRequestException(
          `${client.companyName} is on credit hold. Clear the outstanding balance before issuing a new invoice.`
        );
      }
      if (client.creditLimit != null && Number(client.creditLimit) > 0) {
        const subtotalForLimit = lines.reduce((s: number, l: any) => s + l.amount, 0);
        const taxForLimit = body.taxApplicable && body.taxRate ? (subtotalForLimit * Number(body.taxRate)) / 100 : 0;
        const discountForLimit = body.discountRate ? (subtotalForLimit * Number(body.discountRate)) / 100 : 0;
        const newGrand = Math.max(0, subtotalForLimit + taxForLimit - discountForLimit + Number(body.shippingFee ?? 0));
        const openInvoices = await this.prisma.invoice.findMany({
          where: { clientId: target.clientId, status: { in: ACTIVE_STATUSES as InvoiceStatus[] } },
          include: { lineItems: true, payments: true, ...INVOICE_CREDIT_INCLUDE },
        });
        const outstanding = openInvoices.reduce((s, inv) => s + invoiceTotals(inv).balanceBdt, 0);
        const limit = Number(client.creditLimit);
        if (outstanding + newGrand * exchangeRate > limit + 0.01) {
          throw new BadRequestException(
            `${client.companyName} is over its credit limit: outstanding ৳${Math.round(outstanding).toLocaleString("en-US")} + this invoice ৳${Math.round(newGrand * exchangeRate).toLocaleString("en-US")} exceeds ৳${limit.toLocaleString("en-US")}. Raise the limit or collect first.`
          );
        }
      }
    }
    // ── Approval workflow (opt-in) ────────────────────────────────────
    const approvalRequired = await this.invoiceApprovalRequired();
    let invoiceNumber: string = (body.invoiceNumber ?? "").trim() || (await this.ledger.nextInvoiceNumber());
    const clash = await this.prisma.invoice.findUnique({ where: { invoiceNumber } }).catch(() => null);
    if (clash) invoiceNumber = await this.ledger.nextInvoiceNumber();
    const discountRate = body.discountRate != null && body.discountRate !== "" ? Number(body.discountRate) : null;
    const invoice = await (async () => {
      // Two creates that run at the same instant can compute the same "next"
      // number; retry with a fresh number instead of failing the request.
      for (let attempt = 0; ; attempt++) {
        try {
          return await this.prisma.$transaction(async (tx) => {
      const created = await tx.invoice.create({
        data: {
          invoiceNumber,
          clientId: body.clientId,
          projectId: body.projectId,
          invoiceType: body.invoiceType ?? "ONE_TIME",
          currency,
          exchangeRate,
          issueDate: body.issueDate ? new Date(body.issueDate) : new Date(),
          dueDate: body.dueDate ? new Date(body.dueDate) : undefined,
          status: requestedStatus,
          approvalStatus: approvalRequired && POSTABLE_STATUSES.includes(requestedStatus) ? "PENDING" : "APPROVED",
          taxApplicable: body.taxApplicable ?? false,
          taxRate: body.taxRate ?? null,
          discountRate,
          discountAmount: 0,
          shippingFee: body.shippingFee ?? 0,
          templateStyle: body.templateStyle ?? "modern-orange",
          terms: body.terms,
          paymentDetails: body.paymentDetails ?? undefined,
          notes: body.notes,
          createdById,
          ...signer,
          lineItems: {
            create: lines,
          },
        },
        include: { client: { select: { id: true, companyName: true } }, lineItems: true },
      });
      const createdTotals = invoiceTotals(created);
      if (createdTotals.discount !== Number(created.discountAmount ?? 0)) {
        await tx.invoice.update({ where: { id: created.id }, data: { discountAmount: createdTotals.discount } });
        (created as any).discountAmount = createdTotals.discount;
      }
      if (body.installments?.length) {
        await tx.installment.createMany({
          data: body.installments.map((s: any, i: number) => ({
            invoiceId: created.id,
            sequence: i + 1,
            amount: s.amount,
            dueDate: new Date(s.dueDate),
          })),
        });
      }
      if (POSTABLE_STATUSES.includes(created.status) && created.approvalStatus === "APPROVED") await this.ledger.postInvoiceGL(created, createdById, tx);
      await logAudit(tx, "Invoice", created.id, "created", { invoiceNumber });
      return created;
          }, { timeout: 15000 });
        } catch (error: any) {
          if (error?.code === "P2002" && attempt < 5) {
            invoiceNumber = await this.ledger.nextInvoiceNumber();
            continue;
          }
          throw error;
        }
      }
    })();
    try {
      await this.notifications.notifyRole(
        "Finance",
        "INVOICE_CREATED",
        "New Invoice Created",
        `Invoice ${invoice.invoiceNumber} for ${invoice.client.companyName} has been created.`,
        `/capital/invoices?inv=${invoice.id}`,
        createdById
      );
    } catch {}
    await this.syncProjectBilling(body.projectId ?? null);
    await invalidateFinance(this.cache);
    // A freshly created invoice cannot be PAID without money against it.
    if (invoice.status === "PAID" || invoice.status === "PARTIALLY_PAID") {
      await this.recomputeInvoiceStatus(invoice.id).catch(() => {});
    }
    await this.refreshClientHealth(invoice.clientId);
    // WhatsApp automation (never blocks the request)
    if (ACTIVE_STATUSES.includes(invoice.status)) void this.wa.notifyInvoiceSent(invoice.id).catch(() => {});
    return invoice;
  }


  async updateInvoice(id: string, body: any, actorId?: string) {
    const existing = await this.prisma.invoice.findUnique({
      where: { id },
      include: { lineItems: true, payments: true, creditNotes: { select: { id: true, status: true } } },
    });
    if (!existing) throw new NotFoundException("Invoice not found");
    this.assertRates(body);
    // Voiding is its own flow: it has to reverse the invoice journal *and* every
    // credit note attached to it, otherwise AR keeps a phantom credit. It is
    // idempotent, so re-running it on an already-void invoice repairs historical
    // bad voids instead of silently doing nothing.
    if (body.status === "VOID") {
      if (existing.payments.length) {
        throw new BadRequestException(
          `Invoice ${existing.invoiceNumber} has ${existing.payments.length} payment(s). Refund or credit them first, then void the invoice.`
        );
      }
      const voided = await this.prisma.$transaction(async (tx) => {
        await this.voidInvoiceWithin(tx, id, actorId);
        return tx.invoice.findUnique({ where: { id }, include: { client: { select: { id: true, companyName: true } }, lineItems: true, payments: true } });
      }, { timeout: 15000 });
      await this.syncProjectBilling(existing.projectId);
      await invalidateFinance(this.cache);
      await this.refreshClientHealth(existing.clientId);
      return voided;
    }
    const nextLines = body.lines ?? body.lineItems;
    const lines = nextLines !== undefined ? this.normalizeLines(nextLines) : null;
    if (body.projectId !== undefined || body.clientId !== undefined) {
      const target = await this.resolveBillingTarget(
        body.clientId ?? existing.clientId,
        body.projectId === undefined ? existing.projectId : body.projectId || null
      );
      body = { ...body, clientId: target.clientId };
      if (body.projectId !== undefined) body.projectId = target.projectId ?? undefined;
    }
    const data: any = {};
    for (const f of ["status", "invoiceType", "issueDate", "dueDate", "taxApplicable", "taxRate", "discountRate", "shippingFee", "templateStyle", "terms", "paymentDetails", "notes", "projectId", "clientId", "currency", "exchangeRate"]) {
      if (body[f] === undefined || body[f] === "") continue;
      data[f] = f.includes("Date") && body[f] ? new Date(body[f]) : body[f];
    }
    if (body.dueDate === null) data.dueDate = null;
    // Changing the currency without a rate would keep a 1:1 conversion and
    // silently re-book the receivable at face value.
    const nextCurrency = (data.currency ?? existing.currency) as string;
    if (nextCurrency !== "BDT") {
      const effectiveRate =
        data.exchangeRate !== undefined
          ? Number(data.exchangeRate)
          : existing.currency === nextCurrency
            ? Number(existing.exchangeRate ?? 1)
            : NaN;
      if (!Number.isFinite(effectiveRate) || effectiveRate <= 0) {
        throw new BadRequestException(`An exchange rate is required for ${nextCurrency} invoices`);
      }
      if (existing.currency !== nextCurrency && !(effectiveRate > 1)) {
        throw new BadRequestException(`An exchange rate greater than 1 is required for ${nextCurrency} invoices`);
      }
    }
    const wasPosted = POSTABLE_STATUSES.includes(existing.status);
    const willPost = body.status !== undefined ? POSTABLE_STATUSES.includes(body.status) : wasPosted;
    if (willPost && !wasPosted && (existing as any).approvalStatus === "PENDING") {
      throw new BadRequestException(
        `Invoice ${existing.invoiceNumber} is waiting for approval — approve it before issuing.`
      );
    }
    // Only these fields can change what the ledger should say. Editing notes,
    // terms, due date, payment details or installments must NOT reverse and
    // re-post the journal (that used to double-book revenue on a notes edit).
    const ledgerFieldsChanged =
      lines !== null ||
      body.status !== undefined ||
      body.taxApplicable !== undefined ||
      body.taxRate !== undefined ||
      body.discountRate !== undefined ||
      body.shippingFee !== undefined ||
      body.issueDate !== undefined ||
      body.currency !== undefined ||
      body.exchangeRate !== undefined;
    const updated = await this.prisma.$transaction(async (tx) => {
      if (lines) {
        await tx.invoiceLineItem.deleteMany({ where: { invoiceId: id } });
        data.lineItems = { create: lines };
      }
      if (body.installments) {
        await tx.installment.deleteMany({ where: { invoiceId: id } });
        data.installments = {
          create: body.installments.map((s: any, i: number) => ({
            sequence: i + 1,
            amount: s.amount,
            dueDate: new Date(s.dueDate),
          })),
        };
      }
      if (wasPosted && ledgerFieldsChanged) {
        await this.ledger.reverseGL(id, actorId, tx, ["INVOICE"]);
      }
      const next = await tx.invoice.update({
        where: { id },
        data,
        include: { client: { select: { id: true, companyName: true } }, lineItems: true, payments: true },
      });
      const updatedTotals = invoiceTotals(next);
      if (updatedTotals.discount !== Number((next as any).discountAmount ?? 0)) {
        await tx.invoice.update({ where: { id }, data: { discountAmount: updatedTotals.discount } });
        (next as any).discountAmount = updatedTotals.discount;
      }
      // Re-post only when something actually changed (or the document just
      // became postable). A pure metadata edit leaves the ledger untouched.
      if (willPost && (!wasPosted || ledgerFieldsChanged) && (next as any).approvalStatus === "APPROVED") await this.ledger.postInvoiceGL(next, actorId, tx);
      await logAudit(tx, "Invoice", id, "updated", { from: existing.status, to: body.status ?? existing.status }, actorId);
      return next;
    }, { timeout: 15000 });
    if (body.projectId && body.projectId !== existing.projectId) {
      await this.syncProjectBilling(existing.projectId);
    }
    await this.syncProjectBilling(body.projectId ?? existing.projectId);
    await invalidateFinance(this.cache);
    // "Mark as paid" without a payment row would leave the receivable open in
    // the ledger — let the money itself decide PAID / PARTIALLY_PAID. This also
    // keeps the list badge truthful after a line/amount edit.
    if (ledgerFieldsChanged) {
      await this.recomputeInvoiceStatus(id).catch(() => {});
    }
    await this.refreshClientHealth(updated.clientId ?? existing.clientId);
    // Moving an invoice between clients changes both balances.
    if (existing.clientId !== updated.clientId) await this.refreshClientHealth(existing.clientId);
    // first activation (DRAFT → SENT etc.) triggers the invoice_issued WhatsApp
    if (body.status && !ACTIVE_STATUSES.includes(existing.status) && ACTIVE_STATUSES.includes(body.status)) {
      void this.wa.notifyInvoiceSent(id).catch(() => {});
    }
    return updated;
  }


  async duplicateInvoice(id: string) {
    const src = await this.prisma.invoice.findUnique({ where: { id }, include: { lineItems: true } });
    if (!src) throw new NotFoundException("Invoice not found");
    // A duplicate is a copy of the document it came from: keep the signer that
    // document carried. Only an older invoice with no snapshot falls back to
    // the signature currently on file.
    const signer =
      src.signatureImageUrl || src.signerName || src.signerTitle
        ? {
            signatureImageUrl: src.signatureImageUrl,
            signerName: src.signerName,
            signerTitle: src.signerTitle,
          }
        : await getSignerSnapshot(this.prisma);
    const invoice = await this.prisma.invoice.create({
      data: {
        invoiceNumber: await this.ledger.nextInvoiceNumber(),
        clientId: src.clientId,
        projectId: src.projectId,
        invoiceType: src.invoiceType,
        issueDate: new Date(),
        dueDate: src.dueDate,
        status: "DRAFT",
        taxApplicable: src.taxApplicable,
        taxRate: src.taxRate,
        discountRate: src.discountRate,
        shippingFee: src.shippingFee,
        templateStyle: src.templateStyle,
        terms: src.terms,
        paymentDetails: src.paymentDetails ?? undefined,
        notes: src.notes,
        ...signer,
        lineItems: {
          create: src.lineItems.map((l) => ({
            description: l.description,
            quantity: l.quantity,
            unitPrice: l.unitPrice,
            amount: l.amount,
            revenueTag: l.revenueTag,
          })),
        },
      },
      include: { lineItems: true },
    });
    const dupTotals = invoiceTotals(invoice);
    if (dupTotals.discount > 0) {
      await this.prisma.invoice.update({ where: { id: invoice.id }, data: { discountAmount: dupTotals.discount } });
    }
    await this.syncProjectBilling(src.projectId);
    await invalidateFinance(this.cache);
    return invoice;
  }


  async deleteInvoice(id: string, actorId?: string) {
    const inv = await this.prisma.invoice.findUnique({ where: { id }, include: { payments: true, creditNotes: { select: { referenceNumber: true } } } }).catch(() => null);
    if (!inv) throw new NotFoundException("Invoice not found");
    // Financial records are never hard-deleted (PRD §14). A draft with no cash
    // against it is not a financial record yet, so it may be removed; anything
    // issued is voided and kept for the ledger and the audit trail.
    if (inv.status !== "DRAFT" || inv.payments.length > 0) {
      if (inv.payments.length > 0) {
        throw new BadRequestException(
          `Invoice ${inv.invoiceNumber} has ${inv.payments.length} payment(s). Refund or credit them first, then void the invoice.`
        );
      }
      await this.prisma.$transaction(async (tx) => {
        await this.voidInvoiceWithin(tx, id, actorId);
      }, { timeout: 15000 });
      await this.syncProjectBilling(inv.projectId);
      await invalidateFinance(this.cache);
      await this.refreshClientHealth(inv.clientId);
      return { ok: true, voided: true };
    }
    // A draft can only be hard-deleted when nothing financial hangs off it. A
    // credit note is an issued accounting document with its own journal, so a
    // draft carrying one is voided instead (which reverses that journal too).
    if (inv.creditNotes.length) {
      await this.prisma.$transaction(async (tx) => {
        await this.voidInvoiceWithin(tx, id, actorId);
      }, { timeout: 15000 });
      await this.syncProjectBilling(inv.projectId);
      await invalidateFinance(this.cache);
      await this.refreshClientHealth(inv.clientId);
      return { ok: true, voided: true };
    }
    await this.prisma.$transaction(async (tx) => {
      for (const p of inv.payments) {
        if (p.balanceCredited && p.bankAccountId && p.type === "IN") {
          await this.ledger.debitBankAccount(p.bankAccountId, Number(p.amount), tx);
        }
        if (p.balanceCredited && p.bankAccountId && p.type === "REFUND") {
          await this.ledger.creditBankAccount(p.bankAccountId, Number(p.amount), tx);
        }
      }
      await this.ledger.reverseGL(id, actorId, tx, ["INVOICE"]);
      await tx.invoice.delete({ where: { id } });
      await logAudit(tx, "Invoice", id, "deleted", { invoiceNumber: inv.invoiceNumber, status: inv.status }, actorId);
    }, { timeout: 15000 });
    await this.syncProjectBilling(inv.projectId);
    await invalidateFinance(this.cache);
    await this.refreshClientHealth(inv.clientId);
    return { ok: true, voided: false };
  }

  /**
   * Void an issued invoice **and everything attached to it**.
   *
   * Voiding used to reverse only the INVOICE journal, so an issued credit note
   * (or write-off, or refund) kept its AR movement alive and left a permanent
   * phantom credit on the customer's account. Every attached credit document is
   * now reversed and marked VOID in the same transaction.
   */
  private async voidInvoiceWithin(tx: CapitalDb, invoiceId: string, actorId?: string) {
    const invoice = await tx.invoice.findUnique({ where: { id: invoiceId }, select: { invoiceNumber: true } });
    const notes = await tx.creditNote.findMany({
      where: { invoiceId, status: { not: "VOID" } },
      select: { id: true, referenceNumber: true },
    });
    for (const note of notes) {
      for (let guard = 0; guard < 5; guard++) {
        const reversal = await this.ledger.reverseGL(note.id, actorId, tx, ["CREDIT_NOTE", "REFUND", "WRITE_OFF"]);
        if (!reversal) break;
      }
    }
    if (notes.length) {
      await tx.creditNote.updateMany({ where: { invoiceId, status: { not: "VOID" } }, data: { status: "VOID" } });
    }
    await this.ledger.reverseGL(invoiceId, actorId, tx, ["INVOICE"]);
    // A voided invoice cannot hold a customer advance: the money either belongs
    // to another invoice or must be refunded, but it is not a receivable.
    await this.ledger.reverseGL(invoiceId, actorId, tx, ["OVERPAYMENT"]);
    if (invoice?.invoiceNumber) {
      await tx.creditBalance.deleteMany({ where: { source: `Overpayment on ${invoice.invoiceNumber}` } });
    }
    await tx.invoice.update({ where: { id: invoiceId }, data: { status: "VOID", shareEnabled: false } });
    await logAudit(tx, "Invoice", invoiceId, "voided", {
      creditNotesVoided: notes.map((n) => n.referenceNumber),
    }, actorId);
    return notes.length;
  }


  async recordPayment(invoiceId: string, body: { amount: number; paymentMethod: string; referenceId?: string; paymentDate?: string; notes?: string; bankAccountId?: string; installmentId?: string; settlementRate?: number | string }, recordedById?: string) {
    if (body.amount === undefined || body.amount === null || Number.isNaN(Number(body.amount)) || Number(body.amount) <= 0) {
      throw new BadRequestException("Payment amount must be greater than zero");
    }
    const invoice = await this.prisma.invoice.findUnique({
      where: { id: invoiceId },
      include: { lineItems: true, payments: true, installments: { orderBy: { sequence: "asc" } }, client: { select: { id: true, companyName: true } } },
    });
    if (!invoice) throw new NotFoundException("Invoice not found");
    // A draft has no receivable or revenue journal yet; taking money against it
    // would leave the ledger and the client's account out of balance.
    if (invoice.status === "DRAFT") {
      throw new BadRequestException("This invoice is still a draft — issue it first, then record the payment.");
    }
    if (["CANCELLED", "VOID"].includes(invoice.status)) {
      throw new BadRequestException(`Cannot record a payment on a ${invoice.status.toLowerCase()} invoice.`);
    }
    const t = invoiceTotals(invoice);
    const total = t.grand;
    const paidSoFar = t.paid;
    // All money movement is atomic: installment, payment, bank, GL, status
    // commit together or roll back together.
    const saved = await this.prisma.$transaction(async (tx) => {
      let installmentId = body.installmentId ?? null;
      if (invoice.installments.length) {
        // Allocate the payment across the plan in sequence, never over-crediting
        // an installment: a ৳1,200 payment on 2×৳500 closes both rows.
        const ordered = [...invoice.installments].sort((a, b) => a.sequence - b.sequence);
        const start = body.installmentId
          ? Math.max(0, ordered.findIndex((s) => s.id === body.installmentId))
          : Math.max(0, ordered.findIndex((s) => s.status !== "PAID"));
        let remaining = Number(body.amount);
        for (let i = start; i < ordered.length && remaining > 0.001; i++) {
          const target = ordered[i];
          const balance = Math.max(Number(target.amount) - Number(target.paidAmount), 0);
          if (balance <= 0) continue;
          const applied = Math.min(remaining, balance);
          const newPaid = Math.round((Number(target.paidAmount) + applied) * 100) / 100;
          await tx.installment.update({
            where: { id: target.id },
            data: { paidAmount: newPaid, status: newPaid >= Number(target.amount) ? "PAID" : "PARTIAL" },
          });
          if (!installmentId) installmentId = target.id;
          remaining -= applied;
        }
      }
      const referenceId = body.referenceId ?? (installmentId ? `${invoice.invoiceNumber}/#${invoice.installments.find((s) => s.id === installmentId)?.sequence ?? 1}` : null);
      const payment = await tx.payment.create({
        data: {
          invoiceId,
          installmentId,
          amount: body.amount,
          currency: invoice.currency,
          exchangeRate: invoice.exchangeRate ?? 1,
          paymentMethod: body.paymentMethod as any,
          referenceId,
          paymentDate: body.paymentDate ? new Date(body.paymentDate) : new Date(),
          notes: body.notes,
          recordedById,
        },
      });
      const bankId = body.bankAccountId ?? (await this.ledger.defaultBankAccount(tx));
      // Cash actually received is in BDT. A foreign invoice is cleared at its own
      // rate; when the bank converted at a different rate the difference is a
      // realised FX gain/loss, not part of the receivable.
      const invoiceRate = Number(invoice.exchangeRate ?? 1) || 1;
      const settlementRate =
        body.settlementRate !== undefined && body.settlementRate !== null && body.settlementRate !== ""
          ? Number(body.settlementRate)
          : invoiceRate;
      if (!Number.isFinite(settlementRate) || settlementRate <= 0) {
        throw new BadRequestException("settlementRate must be greater than zero");
      }
      const bdtAmount = Math.round(Number(body.amount) * settlementRate * 100) / 100; // cash received
      const bdtInvoice = toBdt(Number(body.amount), invoice); // receivable cleared
      const realizedFx = Math.round((bdtAmount - bdtInvoice) * 100) / 100;
      if (bankId) {
        await this.ledger.creditBankAccount(bankId, bdtAmount, tx);
        await tx.payment.update({
          where: { id: payment.id },
          data: {
            bankAccountId: bankId,
            balanceCredited: true,
            settlementRate,
            realizedFx,
          },
        });
      }
      const [acctBank, acctAR] = await Promise.all([this.ledger.accountByCode("1200", tx), this.ledger.accountByCode("1100", tx)]);
      const paymentLines: { accountId: string; debit: number; credit: number; memo?: string }[] = [
        { accountId: acctBank.id, debit: bdtAmount, credit: 0 },
        { accountId: acctAR.id, debit: 0, credit: bdtInvoice },
      ];
      if (Math.abs(realizedFx) > 0.005) {
        if (realizedFx > 0) {
          const acctGain = await this.ledger.ensureAccount("4470", "Realized FX Gain", "REVENUE", tx);
          paymentLines.push({ accountId: acctGain.id, debit: 0, credit: realizedFx, memo: "Realized FX on settlement" });
        } else {
          const acctLoss = await this.ledger.ensureAccount("6670", "Realized FX Loss", "OPEX", tx);
          paymentLines.push({ accountId: acctLoss.id, debit: Math.abs(realizedFx), credit: 0, memo: "Realized FX on settlement" });
        }
      }
      await this.ledger.postGL(
        "PAYMENT",
        `${invoice.invoiceNumber} / ${referenceId ?? payment.id}`,
        body.paymentDate ? new Date(body.paymentDate) : new Date(),
        payment.id,
        null,
        paymentLines,
        recordedById,
        tx
      );
      // Status always comes from the money actually recorded (payments, refunds
      // and credit notes), never from the requested amount.
      const fresh = await tx.invoice.findUnique({
        where: { id: invoiceId },
        include: { lineItems: true, payments: true, ...INVOICE_CREDIT_INCLUDE },
      });
      const freshTotals = invoiceTotals(fresh);
      const settled = freshTotals.paid + freshTotals.credits >= freshTotals.grand;
      const status = settled && freshTotals.grand > 0 ? "PAID" : freshTotals.paid > 0 ? "PARTIALLY_PAID" : invoice.status;
      await tx.invoice.update({ where: { id: invoiceId }, data: { status } });
      await logAudit(tx, "Invoice", invoiceId, "payment_recorded", { amount: body.amount, status, installment: installmentId ?? null });
      const updatedInvoice = await tx.invoice.findUnique({ where: { id: invoiceId }, include: { lineItems: true, payments: true, ...INVOICE_CREDIT_INCLUDE, client: { select: { id: true } } } });
      if (updatedInvoice) await this.applyOverpayment(updatedInvoice, tx, recordedById);
      return tx.payment.findUnique({ where: { id: payment.id } });
    }, { timeout: 15000 });
    try {
      const full = await this.prisma.invoice.findUnique({ where: { id: invoiceId }, select: { createdById: true } });
      const paid = paidSoFar + Number(body.amount);
      const status = paid >= total ? "PAID" : "PARTIALLY_PAID";
      const msg = `${invoice.client.companyName} paid ৳${Number(body.amount).toLocaleString()} on ${invoice.invoiceNumber}${status === "PAID" ? " — fully paid ✓" : ""}.`;
      await this.notifications.notifyRole("Finance", "INVOICE_PAID", status === "PAID" ? "Invoice fully paid" : "Payment recorded", msg, `/capital/invoices?inv=${invoiceId}`, recordedById);
      await this.notifications.notifyRole("Owner", "INVOICE_PAID", status === "PAID" ? "Invoice fully paid" : "Payment recorded", msg, `/capital/invoices?inv=${invoiceId}`, recordedById);
      if (full?.createdById && full.createdById !== recordedById) {
        await this.notifications.create(full.createdById, "INVOICE_PAID", status === "PAID" ? "Invoice fully paid" : "Payment recorded", msg, `/capital/invoices?inv=${invoiceId}`);
      }
    } catch {}
    await this.syncProjectBilling(invoice.projectId);
    await invalidateFinance(this.cache);
    await this.refreshClientHealth(invoice.clientId);
    void this.wa.notifyPaymentReceived(invoiceId, { amount: Number(body.amount), referenceId: (saved as any)?.referenceId ?? null }).catch(() => {});
    return saved;
  }

  /**
   * Undo a single payment. A wrong amount previously could only be "refunded"
   * (which moves money the other way) — this removes the payment row, its
   * journal, the installment allocation and the cash it put in the bank.
   */
  async deletePayment(invoiceId: string, paymentId: string, actorId?: string) {
    const payment = await this.prisma.payment.findFirst({
      where: { id: paymentId, invoiceId },
      include: { installment: { select: { id: true, paidAmount: true, amount: true } } },
    });
    if (!payment) throw new NotFoundException("Payment not found");
    if (payment.type === "REFUND") {
      throw new BadRequestException("Refunds are reversed from their credit note, not deleted here.");
    }
    const invoice = await this.prisma.invoice.findUnique({ where: { id: invoiceId }, select: { id: true, projectId: true, clientId: true } });
    if (!invoice) throw new NotFoundException("Invoice not found");
    await this.prisma.$transaction(async (tx) => {
      // New payments own their GL entry (sourceId = payment.id). Legacy rows used
      // the invoice id, so fall back to matching the reference string.
      const entry =
        (await tx.journalEntry.findFirst({ where: { sourceId: payment.id, entryType: "PAYMENT" }, orderBy: { createdAt: "desc" } })) ??
        (await tx.journalEntry.findFirst({
          where: {
            sourceId: invoiceId,
            entryType: "PAYMENT",
            OR: [
              ...(payment.referenceId ? [{ reference: { contains: `/ ${payment.referenceId}` } }] : []),
              { reference: { contains: `/ ${payment.id}` } },
            ],
          },
          orderBy: { createdAt: "desc" },
        }));
      if (entry) await this.ledger.reverseJournalEntry(entry.id, actorId, tx);
      if (payment.balanceCredited && payment.bankAccountId) {
        // Remove the cash that this payment had added to the bank.
        const bdt = toBdt(Number(payment.amount), payment);
        await this.ledger.debitBankAccount(payment.bankAccountId, bdt, tx);
      }
      if (payment.installment) {
        const nextPaid = Math.max(Number(payment.installment.paidAmount) - Number(payment.amount), 0);
        await tx.installment.update({
          where: { id: payment.installment.id },
          data: { paidAmount: nextPaid, status: nextPaid <= 0 ? "PENDING" : nextPaid >= Number(payment.installment.amount) ? "PAID" : "PARTIAL" },
        });
      }
      await tx.payment.delete({ where: { id: payment.id } });
      // Recompute status from what is left.
      const fresh = await tx.invoice.findUnique({ where: { id: invoiceId }, include: { lineItems: true, payments: true, ...INVOICE_CREDIT_INCLUDE } });
      if (fresh && !["DRAFT", "CANCELLED", "VOID"].includes(fresh.status)) {
        const t = invoiceTotals(fresh);
        const settled = t.paid + t.credits >= t.grand;
        const today = startOfTodayUtc();
        const pastDue = !!fresh.dueDate && new Date(fresh.dueDate).getTime() < today.getTime();
        const status = settled && t.grand > 0 ? "PAID" : t.paid > 0 ? "PARTIALLY_PAID" : pastDue ? "OVERDUE" : "SENT";
        await tx.invoice.update({ where: { id: invoiceId }, data: { status } });
      }
      await logAudit(tx, "Invoice", invoiceId, "payment_deleted", { paymentId: payment.id, amount: Number(payment.amount) }, actorId);
      // Removing a payment can turn an advance back into a normal balance.
      const afterDelete = await tx.invoice.findUnique({ where: { id: invoiceId }, include: { lineItems: true, payments: true, ...INVOICE_CREDIT_INCLUDE } });
      if (afterDelete && !["DRAFT", "CANCELLED", "VOID"].includes(afterDelete.status)) {
        await this.applyOverpayment(afterDelete, tx, actorId);
      }
    }, { timeout: 15000 });
    await this.syncProjectBilling(invoice.projectId);
    await invalidateFinance(this.cache);
    await this.refreshClientHealth(invoice.clientId);
    return { ok: true };
  }

  // ── Public share links + WhatsApp manual hooks ─────────────────────

  async shareInfo(id: string) {
    const inv = await this.prisma.invoice.findUnique({ where: { id }, select: { id: true, shareToken: true, shareEnabled: true } });
    if (!inv) throw new NotFoundException("Invoice not found");
    return { hasToken: !!inv.shareToken, shareEnabled: inv.shareEnabled, token: inv.shareToken };
  }

  async rotateShareToken(id: string) {
    const inv = await this.prisma.invoice.findUnique({ where: { id }, select: { id: true } });
    if (!inv) throw new NotFoundException("Invoice not found");
    const { randomShareToken } = await import("../common/crypto");
    const updated = await this.prisma.invoice.update({ where: { id }, data: { shareToken: randomShareToken(), shareEnabled: true } });
    return { token: updated.shareToken };
  }

  async revokeShareToken(id: string) {
    await this.prisma.invoice.update({ where: { id }, data: { shareToken: null } }).catch(() => null);
    return { ok: true };
  }

  /** Return the existing share token, creating one only when missing (QR-safe). */
  async ensureShareToken(id: string) {
    const inv = await this.prisma.invoice.findUnique({ where: { id }, select: { id: true, shareToken: true, shareEnabled: true } });
    if (!inv) throw new NotFoundException("Invoice not found");
    if (inv.shareToken && inv.shareEnabled) return { token: inv.shareToken, created: false };
    const { randomShareToken } = await import("../common/crypto");
    const updated = await this.prisma.invoice.update({ where: { id }, data: { shareToken: randomShareToken(), shareEnabled: true } });
    return { token: updated.shareToken, created: true };
  }

  async whatsappLogs(id: string) {
    return this.prisma.whatsappMessageLog.findMany({ where: { relatedInvoiceId: id }, orderBy: { createdAt: "desc" }, take: 20 });
  }

  /** Staff-safe public payload for the no-login share page (same data as the PDF). */
  async publicInvoiceByToken(token: string) {
    const inv: any = await this.prisma.invoice.findFirst({
      where: { shareToken: token, shareEnabled: true },
      include: {
        lineItems: true,
        payments: { orderBy: { paymentDate: "desc" } },
        ...INVOICE_CREDIT_INCLUDE,
        project: { select: { id: true, name: true } },
        client: { select: { companyName: true } },
      },
    });
    if (!inv || ["VOID", "CANCELLED"].includes(inv.status)) throw new NotFoundException("Invoice link is invalid or revoked");
    const t = invoiceTotals(inv);
    const branding = await getBrandingConfig(this.prisma).catch(() => null);
    const statement = inv.projectId ? await this.projectBalance(inv.id).catch(() => null) : null;
    return {
      invoiceNumber: inv.invoiceNumber,
      issueDate: inv.issueDate,
      dueDate: inv.dueDate,
      status: inv.status,
      invoiceType: inv.invoiceType,
      currency: inv.currency,
      taxApplicable: inv.taxApplicable,
      taxRate: Number(inv.taxRate ?? 0),
      discountRate: Number(inv.discountRate ?? 0),
      shippingFee: Number(inv.shippingFee ?? 0),
      templateStyle: inv.templateStyle,
      terms: inv.terms,
      notes: inv.notes,
      client: { companyName: inv.client.companyName },
      project: inv.project ? { id: inv.project.id, name: inv.project.name } : null,
      lineItems: (inv.lineItems ?? []).map((l: any) => ({ id: l.id, description: l.description, quantity: Number(l.quantity), unitPrice: Number(l.unitPrice), amount: Number(l.amount) })),
      payments: (inv.payments ?? []).map((p: any) => ({ id: p.id, amount: Number(p.amount), paymentMethod: p.paymentMethod, referenceId: p.referenceId, paymentDate: p.paymentDate })),
      totals: t,
      projectBalance: statement?.project && !(statement as any).reason ? statement : null,
      paymentAccounts: await this.paymentAccounts(),
      // The invoice's own signer snapshot wins over the live branding so a
      // shared link keeps showing the signature the document was issued with.
      signatureImageUrl: inv.signatureImageUrl ?? branding?.signatureImageUrl ?? null,
      signerName: inv.signerName ?? branding?.authorizedSignerName ?? null,
      signerTitle: inv.signerTitle ?? branding?.authorizedSignerTitle ?? null,
      branding: branding
        ? {
            appName: branding.appName, tagline: branding.tagline, email: branding.email, phone: branding.phone,
            address: branding.address, city: branding.city, country: branding.country, website: branding.website,
            logoDarkUrl: branding.logoDarkUrl, primaryColor: branding.primaryColor,
            authorizedSignerName: inv.signerName ?? branding.authorizedSignerName,
            authorizedSignerTitle: inv.signerTitle ?? branding.authorizedSignerTitle,
            signatureImageUrl: inv.signatureImageUrl ?? branding.signatureImageUrl,
            defaultPaymentDetails: branding.defaultPaymentDetails,
            defaultTerms: branding.defaultTerms, defaultNotes: branding.defaultNotes,
          }
        : inv.signatureImageUrl || inv.signerName
          ? {
              authorizedSignerName: inv.signerName,
              authorizedSignerTitle: inv.signerTitle,
              signatureImageUrl: inv.signatureImageUrl,
            }
          : null,
    };
  }

  // ── Expenses ─────────────────────────────────────────────────────────


  async income(query: { q?: string; limit?: string }) {
    const take = Math.min(800, Math.max(1, Number(query.limit) || 300));
    const [payments, manual, dollarSales, matched] = await Promise.all([
      this.prisma.payment.findMany({
        // Income only: vendor payouts live in the same table with type OUT and
        // used to appear here as if customers had paid us.
        where: {
          ...RECEIPT_PAYMENT_FILTER,
          ...(query.q ? { invoice: { client: { companyName: { contains: query.q, mode: "insensitive" as const } } } } : {}),
        },
        include: {
          invoice: { select: { id: true, invoiceNumber: true, invoiceType: true, client: { select: { companyName: true } }, project: { select: { name: true } } } },
          recordedBy: { select: { name: true } },
          bankAccount: { select: { id: true, accountName: true } },
        },
        orderBy: { paymentDate: "desc" },
        take,
      }),
      this.prisma.manualIncome.findMany({
        where: query.q
          ? {
              OR: [
                { description: { contains: query.q, mode: "insensitive" } },
                { referenceId: { contains: query.q, mode: "insensitive" } },
                { client: { companyName: { contains: query.q, mode: "insensitive" } } },
                { project: { name: { contains: query.q, mode: "insensitive" } } },
              ],
            }
          : undefined,
        include: {
          recordedBy: { select: { name: true } },
          bankAccount: { select: { id: true, accountName: true } },
          client: { select: { id: true, companyName: true } },
          project: { select: { id: true, name: true } },
        },
        orderBy: { date: "desc" },
        take,
      }),
      // Dollar sales contribute their FX spread (profit), not the gross BDT —
      // the principal is a balance-sheet conversion, only the gain is income.
      this.prisma.dollarSale.findMany({
        where: query.q
          ? {
              OR: [
                { reference: { contains: query.q, mode: "insensitive" } },
                { client: { companyName: { contains: query.q, mode: "insensitive" } } },
              ],
            }
          : undefined,
        include: { client: { select: { companyName: true } } },
        orderBy: { date: "desc" },
        take,
      }),
      // A payment is "reconciled" when a bank statement line was matched to it.
      this.prisma.reconciliationRecord.findMany({
        where: { matchedPaymentId: { not: null } },
        select: { matchedPaymentId: true },
      }),
    ]);
    const reconciled = new Set(matched.map((m) => m.matchedPaymentId));
    const fromPayments = payments.map((p) => ({
      id: p.id,
      source: "invoice",
      date: p.paymentDate,
      // A refund is money going back to the client, so it must reduce income.
      amount: p.type === "REFUND" ? -toBdt(Number(p.amount), p) : toBdt(Number(p.amount), p),
      currency: p.currency,
      method: p.paymentMethod,
      reference: p.referenceId,
      description: p.invoice?.invoiceNumber ?? "Payment",
      invoice: p.invoice,
      client: p.invoice?.client.companyName ?? null,
      project: p.invoice?.project?.name ?? null,
      category: p.invoice?.invoiceType ?? "PAYMENT",
      recordedBy: p.recordedBy?.name ?? null,
      bankAccount: p.bankAccount?.accountName ?? null,
      reconciled: reconciled.has(p.id),
    }));
    const fromManual = manual.map((m) => ({
      id: m.id,
      source: "manual",
      date: m.date,
      amount: toBdt(Number(m.amount), m),
      currency: m.currency,
      method: m.paymentMethod,
      reference: m.referenceId,
      description: m.description,
      invoice: null,
      client: m.client?.companyName ?? null,
      project: m.project?.name ?? null,
      category: m.category,
      recordedBy: m.recordedBy?.name ?? null,
      bankAccount: m.bankAccount?.accountName ?? null,
      notes: m.notes,
      attachmentUrl: m.attachmentUrl,
      taxWithheld: toBdt(Number(m.taxWithheld ?? 0), m),
      netAmount: toBdt(Number(m.amount) - Number(m.taxWithheld ?? 0), m),
      // Manual income never flows through the payment table, so it is its own
      // bank line: treat it as reconciled only when a statement line exists.
      reconciled: false,
    }));
    const fromDollar = dollarSales.map((s) => ({
      id: s.id,
      source: "dollar",
      date: s.date,
      amount: Number(s.profit),
      currency: "BDT",
      method: s.paymentMethod,
      reference: s.reference,
      description: `Dollar sale ${s.reference} · ${Number(s.usdAmount).toLocaleString("en-US")} USD`,
      invoice: null,
      client: s.client?.companyName ?? null,
      project: null,
      category: "FX_GAIN",
      recordedBy: null,
      bankAccount: null,
      reconciled: false,
      fx: {
        usd: Number(s.usdAmount),
        bdt: Number(s.bdtAmount),
        costRate: Number(s.costRate),
        sellRate: Number(s.effectiveRate),
        marginPct: Number(s.marginPct),
      },
    }));
    return [...fromPayments, ...fromManual, ...fromDollar].sort(
      (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
    );
  }


  async createIncome(body: any, actorId?: string) {
    const amount = Number(body.amount);
    if (!Number.isFinite(amount) || amount <= 0) throw new BadRequestException("Income amount must be greater than zero");
    const taxWithheld = Math.max(0, Number(body.taxWithheld ?? 0));
    if (taxWithheld >= amount) throw new BadRequestException("Tax withheld must be less than the gross amount");
    const net = Math.round((amount - taxWithheld) * 100) / 100;

    let clientId: string | null = body.clientId ?? null;
    let projectId: string | null = body.projectId ?? null;
    if (projectId) {
      const project = await this.prisma.project.findUnique({
        where: { id: projectId },
        select: { id: true, clientId: true, name: true },
      });
      if (!project) throw new BadRequestException("Project not found");
      if (clientId && clientId !== project.clientId) {
        throw new BadRequestException(`Project "${project.name}" belongs to another client`);
      }
      clientId = project.clientId;
    }

    const bankId = body.bankAccountId ?? (await this.ledger.defaultBankAccount());
    const rawDate = body.date ?? body.paymentDate;
    const date = rawDate ? new Date(rawDate) : new Date();
    const rate = Number(body.exchangeRate ?? 1) || 1;

    const income = await this.prisma.$transaction(async (tx) => {
      const row = await tx.manualIncome.create({
        data: {
          description: body.description,
          amount,
          currency: body.currency ?? "BDT",
          exchangeRate: body.exchangeRate ?? 1,
          category: body.category ?? "OTHER_INCOME",
          date,
          paymentMethod: body.paymentMethod ?? "CASH",
          bankAccountId: bankId ?? null,
          notes: body.notes ?? null,
          recordedById: actorId,
          clientId,
          projectId,
          referenceId: body.referenceId ?? null,
          attachmentUrl: body.attachmentUrl ?? null,
          taxWithheld,
        },
      });

      const netBdt = toBdt(net, { exchangeRate: rate });
      if (bankId && netBdt > 0) await this.ledger.creditBankAccount(bankId, netBdt, tx);
      const [acctBank, acctOther] = await Promise.all([
        this.ledger.accountByCode("1200", tx),
        this.ledger.accountByCode("4200", tx),
      ]);
      const lines = [
        { accountId: acctBank.id, debit: netBdt, credit: 0, memo: row.description },
        { accountId: acctOther.id, debit: 0, credit: toBdt(amount, { exchangeRate: rate }), memo: row.category },
      ];
      if (taxWithheld > 0) {
        const acctTax = await this.ledger.ensureAccount("1150", "Tax Withheld Receivable", "ASSET", tx);
        lines.push({ accountId: acctTax.id, debit: toBdt(taxWithheld, { exchangeRate: rate }), credit: 0, memo: "Tax withheld by client" });
      }
      await this.ledger.postGL(
        "MANUAL_INCOME",
        `Income - ${row.description}`,
        date,
        row.id,
        row.notes,
        lines,
        actorId,
        tx
      );
      await logAudit(tx, "ManualIncome", row.id, "created", {
        description: row.description,
        amount,
        taxWithheld,
        clientId,
        projectId,
      }, actorId);
      return row;
    }, { timeout: 15000 });

    await invalidateFinance(this.cache);
    return income;
  }


  async creditNotes() {
    return this.prisma.creditNote.findMany({
      include: { client: { select: { id: true, companyName: true } }, invoice: { select: { id: true, invoiceNumber: true } }, createdBy: { select: { name: true } } },
      orderBy: { date: "desc" },
    });
  }

  /** Remove a manual income entry and reverse its bank + ledger effect. */
  async deleteIncome(id: string, actorId?: string) {
    const row = await this.prisma.manualIncome.findUnique({ where: { id } });
    if (!row) throw new NotFoundException("Income entry not found");
    await this.prisma.$transaction(async (tx) => {
      for (let guard = 0; guard < 5; guard++) {
        const reversal = await this.ledger.reverseGL(id, actorId, tx, ["MANUAL_INCOME"]);
        if (!reversal) break;
      }
      if (row.bankAccountId) {
        const net = toBdt(Number(row.amount) - Number(row.taxWithheld ?? 0), row);
        if (net > 0) await this.ledger.debitBankAccount(row.bankAccountId, net, tx);
      }
      await tx.manualIncome.delete({ where: { id } });
      await logAudit(tx, "ManualIncome", id, "deleted", { amount: Number(row.amount) }, actorId);
    }, { timeout: 15000 });
    await invalidateFinance(this.cache);
    return { ok: true };
  }


  async createCreditNote(body: any, actorId?: string) {
    const amount = Number(body.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new BadRequestException("Credit / refund amount must be greater than zero");
    }
    let invoice: any = null;
    if (body.invoiceId) {      invoice = await this.prisma.invoice.findUnique({
        where: { id: body.invoiceId },
        include: { lineItems: true, payments: true, ...INVOICE_CREDIT_INCLUDE },
      });
      if (!invoice) throw new NotFoundException("Invoice not found");
      if (["DRAFT", "CANCELLED", "VOID"].includes(invoice.status)) {
        throw new BadRequestException(`Invoice ${invoice.invoiceNumber} is ${invoice.status.toLowerCase()} — issue it before crediting or refunding.`);
      }
      if (body.clientId && body.clientId !== invoice.clientId) {
        throw new BadRequestException("The credit note client must match the invoice client.");
      }
      body = { ...body, clientId: invoice.clientId };
    }
    const type = body.type ?? "CREDIT_NOTE";
    if (!["CREDIT_NOTE", "REFUND", "WRITE_OFF"].includes(type)) {
      throw new BadRequestException("type must be CREDIT_NOTE, REFUND or WRITE_OFF");
    }
    // A refund is money going back out against a receipt. Without an invoice
    // the old code skipped every cap and could debit the bank for any amount.
    if (type === "REFUND" && !body.invoiceId) {
      throw new BadRequestException("A refund must reference the invoice it refunds.");
    }
    if (!body.clientId) {
      throw new BadRequestException("clientId is required");
    }
    // Guardrails that stop a typo from inventing money: you can never refund
    // more than was collected, and a credit note can never push an invoice
    // below zero (which would turn a receivable into a phantom negative debt).
    if (invoice && type === "REFUND") {
      const t = invoiceTotals(invoice);
      if (amount > t.paid + 0.001) {
        throw new BadRequestException(
          `Refund of ৳${amount.toLocaleString("en-US")} exceeds the ৳${t.paid.toLocaleString("en-US")} collected on ${invoice.invoiceNumber}.`
        );
      }
    }
    if (invoice && (type === "CREDIT_NOTE" || type === "WRITE_OFF")) {
      const t = invoiceTotals(invoice);
      if (amount > t.balance + 0.001) {
        throw new BadRequestException(
          `${type === "WRITE_OFF" ? "Write-off" : "Credit note"} of ৳${amount.toLocaleString("en-US")} exceeds the ৳${t.balance.toLocaleString("en-US")} outstanding on ${invoice.invoiceNumber}.`
        );
      }
    }
    const creditNote = await this.prisma.$transaction(async (tx) => {
      const referenceNumber = await this.ledger.nextCreditNoteNumber(tx);
      const created = await tx.creditNote.create({
        data: {
          referenceNumber,
          type,
          clientId: body.clientId,
          invoiceId: body.invoiceId ?? null,
          amount,
          currency: body.currency ?? invoice?.currency ?? "BDT",
          exchangeRate: body.exchangeRate ?? invoice?.exchangeRate ?? 1,
          reason: body.reason,
          date: body.date ? new Date(body.date) : new Date(),
          status: "ISSUED",
          createdById: actorId,
        },
      });
      const [acctRevenue, acctAR, acctBank, acctBadDebt] = await Promise.all([
        this.ledger.accountByCode("4000", tx),
        this.ledger.accountByCode("1100", tx),
        this.ledger.accountByCode("1200", tx),
        this.ledger.accountByCode("6500", tx),
      ]);
      // Convert to BDT once, up front: the GL and the bank must agree.
      const bdt = toBdt(amount, { exchangeRate: created.exchangeRate });
      if (type === "CREDIT_NOTE") {
        await this.ledger.postGL("CREDIT_NOTE", referenceNumber, created.date, created.id, body.reason, [
          { accountId: acctRevenue.id, debit: bdt, credit: 0 },
          { accountId: acctAR.id, debit: 0, credit: bdt },
        ], actorId, tx);
        if (!body.invoiceId) {
          await tx.creditBalance.create({ data: { clientId: body.clientId, amount, currency: created.currency, source: `Credit note ${referenceNumber}` } });
        }
      } else if (type === "REFUND") {
        const bankId = body.bankAccountId ?? (await this.ledger.defaultBankAccount(tx));
        const payment = await tx.payment.create({
          data: {
            invoiceId: body.invoiceId ?? null,
            type: "REFUND",
            amount,
            currency: created.currency,
            exchangeRate: created.exchangeRate ?? 1,
            paymentMethod: body.paymentMethod ?? "BANK_TRANSFER",
            referenceId: `RFN-${referenceNumber}`,
            paymentDate: created.date,
            notes: body.reason,
            recordedById: actorId,
          },
        });
        if (bankId) {
          await this.ledger.debitBankAccount(bankId, bdt, tx);
          await tx.payment.update({ where: { id: payment.id }, data: { bankAccountId: bankId, balanceCredited: true } });
        }
        await tx.creditNote.update({ where: { id: created.id }, data: { refundPaymentId: payment.id } });
        await this.ledger.postGL("REFUND", referenceNumber, created.date, created.id, body.reason, [
          { accountId: acctAR.id, debit: bdt, credit: 0 },
          { accountId: acctBank.id, debit: 0, credit: bdt },
        ], actorId, tx);
      } else {
        // WRITE_OFF
        await this.ledger.postGL("WRITE_OFF", referenceNumber, created.date, created.id, body.reason, [
          { accountId: acctBadDebt.id, debit: bdt, credit: 0 },
          { accountId: acctAR.id, debit: 0, credit: bdt },
        ], actorId, tx);
      }
      await logAudit(tx, "CreditNote", created.id, "created", { type, amount, referenceNumber }, actorId);
      return created;
    }, { timeout: 15000 });
    if (body.invoiceId) await this.recomputeInvoiceStatus(body.invoiceId);
    await this.syncProjectBilling(invoice?.projectId ?? null);
    await invalidateFinance(this.cache);
    await this.refreshClientHealth(creditNote.clientId);
    return this.prisma.creditNote.findUnique({ where: { id: creditNote.id }, include: { client: { select: { companyName: true } }, invoice: { select: { invoiceNumber: true } } } });
  }

  // ── Financial statements (GL-derived) ────────────────────────────────
}
