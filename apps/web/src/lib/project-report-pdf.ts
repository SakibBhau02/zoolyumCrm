import { jsPDF } from "jspdf";
import {
  ensurePdfFonts,
  fitImageBox,
  hexToRgb,
  pdfImageFormat,
  registerPdfFonts,
  resolveBrandingImages,
  useBodyFont,
  type InvoiceBranding,
} from "./invoice-pdf";
import { formatBDT } from "./format";
import type { ProjectReport, ReportDeliverableItem } from "./types";
import { createA4Pdf, docFontFamily, fitTextToWidth, pdfSplit, pdfText, pdfWidth } from "./pdf-base";

/**
 * Project progress report – A4 PDF.
 *
 * Built from the report's stored snapshot, never from live data: what the
 * screen showed is what the client receives, even months later.
 */

const PAGE_W = 210;
const PAGE_H = 297;
const M = 14;
const W = PAGE_W - M * 2;
const RM = PAGE_W - M;

const INK: [number, number, number] = [15, 23, 42];
const SLATE: [number, number, number] = [71, 85, 105];
const FAINT: [number, number, number] = [100, 116, 139];
const LINE: [number, number, number] = [228, 228, 231];
const CARD_BG: [number, number, number] = [248, 250, 252];

const KIND_LABEL: Record<string, string> = {
  GRAPHIC: "Graphics",
  VIDEO: "Video",
  PHOTO: "Photo",
  COPY: "Copy",
  OTHER: "Other",
};

const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const day = (v: unknown) =>
  v
    ? new Date(v as string).toLocaleDateString("en-GB", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      })
    : "—";
const shortDay = (v: unknown) =>
  v
    ? new Date(v as string).toLocaleDateString("en-GB", { day: "2-digit", month: "short" })
    : "—";

export async function buildProjectReportPdf(
  report: ProjectReport,
  project: {
    name: string;
    clientName?: string | null;
    currency?: string | null;
    pmName?: string | null;
    uid?: string | null;
    status?: string | null;
    category?: string | null;
    startDate?: string | Date | null;
    targetEndDate?: string | Date | null;
    value?: number | string | null;
  },
  opts?: { branding?: InvoiceBranding | null }
): Promise<jsPDF> {
  await ensurePdfFonts();
  // Branding is a nicety: a broken logo URL must never block the report.
  let withImages: InvoiceBranding | null | undefined = null;
  if (opts?.branding) {
    try {
      withImages = await resolveBrandingImages(opts.branding);
    } catch {
      withImages = null;
    }
  }
  const accent: [number, number, number] =
    (withImages?.primaryColor && hexToRgb(withImages.primaryColor)) || [124, 58, 237];

  const doc = createA4Pdf();
  registerPdfFonts(doc);
  // Inter for Latin copy (matches the screen), Hind Siliguri per Bengali string.
  useBodyFont(doc);
  const font = docFontFamily(doc);
  doc.setFont(font, "normal");

  let y = M;

  // ── our company identity ───────────────────────────────────────────────────
  const logo =
    withImages?.logoBase64 ??
    (withImages?.logoDarkUrl?.startsWith("data:") ? withImages.logoDarkUrl : null);
  const companyName = withImages?.appName?.trim() || "Zoolyum OS";
  let brandX = M + 11;
  if (logo) {
    try {
      let w = 30;
      let h = 9;
      try {
        const props = doc.getImageProperties(logo);
        const fit = fitImageBox(props.width, props.height, 30, 9);
        w = fit.w;
        h = fit.h;
      } catch {}
      doc.addImage(logo, pdfImageFormat(logo), M, y + (9 - h) / 2, w, h);
      brandX = M + 35;
    } catch {
      brandX = M + 11;
    }
  }
  if (!logo || brandX === M + 11) {
    doc.setFillColor(...accent);
    doc.roundedRect(M, y, 7.5, 7.5, 1.8, 1.8, "F");
    doc.setFont(font, "bold");
    doc.setFontSize(7);
    doc.setTextColor(255, 255, 255);
    pdfText(doc, "ZO", M + 3.75, y + 5.2, { align: "center" });
  }

  doc.setFont(font, "bold");
  doc.setFontSize(10);
  doc.setTextColor(...INK);
  pdfText(doc, companyName, brandX, y + 4.2);

  const addressLine = [withImages?.address, withImages?.city, withImages?.country]
    .filter(Boolean)
    .join(", ");
  const contactLine = [
    withImages?.phone ? `Phone: ${withImages.phone}` : null,
    withImages?.email ? `Email: ${withImages.email}` : null,
    withImages?.website,
  ]
    .filter(Boolean)
    .join("   ·   ");

  let infoY = y + 7.4;
  doc.setFont(font, "normal");
  doc.setFontSize(6.2);
  doc.setTextColor(...FAINT);
  if (addressLine) {
    const line = pdfSplit(doc, addressLine, W - (brandX - M) - 28)[0];
    if (line) {
      pdfText(doc, String(line), brandX, infoY);
      infoY += 2.8;
    }
  }
  if (contactLine) {
    const line = pdfSplit(doc, contactLine, W - (brandX - M) - 28)[0];
    if (line) {
      pdfText(doc, String(line), brandX, infoY);
      infoY += 2.8;
    }
  }

  doc.setFont(font, "bold");
  doc.setFontSize(7.5);
  doc.setTextColor(...accent);
  pdfText(doc, "PROJECT REPORT", RM, y + 4.2, { align: "right" });
  doc.setFont(font, "normal");
  doc.setFontSize(6.2);
  doc.setTextColor(...FAINT);
  pdfText(doc, `Generated ${day(report.createdAt)}`, RM, y + 7.6, { align: "right" });
  y = Math.max(y + 12.5, infoY + 1.5);

  // ── hero band with the overall project value ──────────────────────────────
  const heroH = 24;
  doc.setFillColor(...accent);
  doc.roundedRect(M, y, W, heroH, 2.8, 2.8, "F");

  const projectValue = num(
    (project as { value?: unknown }).value ?? null
  );
  const hasValue = projectValue > 0;
  const valueW = hasValue ? 50 : 0;

  doc.setFont(font, "bold");
  doc.setFontSize(6.3);
  doc.setTextColor(255, 255, 255);
  pdfText(doc, 
    `PROGRESS REPORT  ·  ${String(report.status ?? "DRAFT").toUpperCase()}`,
    M + 4.5,
    y + 4.9
  );

  const titleLines = doc
    .splitTextToSize(String(report.title ?? "Progress report"), W - 9 - valueW)
    .slice(0, 2);
  doc.setFontSize(13.5);
  titleLines.forEach((line: string, i: number) => pdfText(doc, line, M + 4.5, y + 10.8 + i * 5.4));

  doc.setFont(font, "normal");
  doc.setFontSize(7.4);
  pdfText(doc, 
    `${day(report.periodStart)}  –  ${day(report.periodEnd)}${
      report.campaignLabel ? `   ·   ${report.campaignLabel}` : ""
    }`,
    M + 4.5,
    y + heroH - 3.2
  );

  if (hasValue) {
    doc.setDrawColor(255, 255, 255);
    doc.setLineWidth(0.2);
    doc.line(RM - valueW - 2, y + 5, RM - valueW - 2, y + heroH - 5);
    doc.setFont(font, "normal");
    doc.setFontSize(5.8);
    doc.setTextColor(255, 255, 255);
    pdfText(doc, "PROJECT VALUE", RM - 4.5, y + 7.2, { align: "right" });
    doc.setFont(font, "bold");
    doc.setFontSize(12);
    pdfText(doc, 
      `${String((project as { currency?: string | null }).currency ?? "BDT")} ${projectValue.toLocaleString(
        "en-US",
        { maximumFractionDigits: 0 }
      )}`,
      RM - 4.5,
      y + 13.8,
      { align: "right" }
    );
    doc.setFont(font, "normal");
    doc.setFontSize(5.6);
    pdfText(doc, "contract value", RM - 4.5, y + 17.8, { align: "right" });
  }
  y += heroH + 3.5;

  // ── project brief ──────────────────────────────────────────────────────────
  const projectCardH = 15.5;
  doc.setFillColor(...CARD_BG);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(M, y, W, projectCardH, 1.8, 1.8, "FD");

  const projectFields: { label: string; value: string }[] = [
    {
      label: "PROJECT",
      value: `${project.name}${project.uid ? `  ·  ${project.uid}` : ""}`,
    },
    { label: "CLIENT", value: project.clientName || "—" },
    {
      label: "STATUS",
      value: [project.status, project.category].filter(Boolean).join("  ·  ") || "—",
    },
    {
      label: "TIMELINE",
      value: `${project.startDate ? day(project.startDate) : "—"}  –  ${
        project.targetEndDate ? day(project.targetEndDate) : "—"
      }`,
    },
    { label: "PROJECT LEAD", value: project.pmName || "—" },
    {
      label: "COMMITTED",
      value: `${num(report.summary?.total ?? 0)} deliverable(s)  ·  ${num(
        report.summary?.shoots?.count ?? 0
      )} shoot day(s)`,
    },
  ];
  const fieldW = (W - 8) / 3;
  projectFields.forEach((field, i) => {
    const col = i % 3;
    const row = Math.floor(i / 3);
    const fx = M + 4 + col * fieldW;
    const fy = y + 4.2 + row * 6.2;
    doc.setFont(font, "normal");
    doc.setFontSize(5.4);
    doc.setTextColor(...FAINT);
    pdfText(doc, field.label, fx, fy);
    doc.setFont(font, "bold");
    doc.setFontSize(6.9);
    doc.setTextColor(...INK);
    const line = pdfSplit(doc, field.value, fieldW - 5)[0];
    pdfText(doc, String(line ?? ""), fx, fy + 2.9);
  });
  y += projectCardH + 4;

  const summary = report.summary;
  const cards = summary
    ? [
        { label: summary.tasks ? "Delivered" : "Delivered (period)", value: String(summary.deliveredInPeriod) },
        { label: "Pending", value: String(summary.pending) },
        { label: "Total committed", value: String(summary.total) },
        { label: "Shoots", value: String(summary.shoots?.count ?? 0) },
        ...(summary.tasks && summary.tasks.total
          ? [
              {
                label: "Tasks done",
                value: `${summary.tasks.done}/${summary.tasks.total}`,
              },
            ]
          : []),
      ]
    : [
        { label: "Completed", value: String(report.completed.length) },
        { label: "Pending", value: String(report.pending.length) },
      ];
  const cardW = (W - (cards.length - 1) * 3) / cards.length;
  cards.forEach((c, i) => {
    const x = M + i * (cardW + 3);
    doc.setFillColor(...CARD_BG);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(x, y, cardW, 15, 1.8, 1.8, "FD");
    doc.setFont(font, "normal");
    doc.setFontSize(6.4);
    doc.setTextColor(...FAINT);
    pdfText(doc, c.label.toUpperCase(), x + 3, y + 5);
    doc.setFont(font, "bold");
    doc.setFontSize(11);
    const labelLower = c.label.toLowerCase();
    if (labelLower.includes("delivered")) doc.setTextColor(16, 122, 87);
    else if (labelLower.includes("pending") || labelLower.includes("open")) doc.setTextColor(180, 83, 9);
    else if (labelLower.includes("shoot")) doc.setTextColor(109, 40, 217);
    else doc.setTextColor(...INK);
    pdfText(doc, c.value, x + 3, y + 11.5);
  });
  y += 21;

  // ── delivery progress ──────────────────────────────────────────────────────
  if (summary) {
    const total = num(summary.total);
    const delivered = num(summary.delivered);
    const pct = total ? Math.min(1, delivered / total) : 0;
    doc.setFillColor(241, 245, 249);
    doc.roundedRect(M, y, W, 3, 1.5, 1.5, "F");
    if (pct > 0) {
      doc.setFillColor(6, 95, 70);
      doc.roundedRect(M, y, Math.max(2, W * pct), 3, 1.5, 1.5, "F");
    }
    doc.setFont(font, "normal");
    doc.setFontSize(6.6);
    doc.setTextColor(...FAINT);
    pdfText(doc, 
      `${Math.round(pct * 100)}% delivered  ·  ${delivered} of ${total} commitments`,
      M,
      y + 6.2
    );
    y += 10;

    const t = summary.tasks;
    if (t && num(t.total) > 0) {
      const tkTotal = num(t.total);
      doc.setFont(font, "bold");
      doc.setFontSize(6.8);
      doc.setTextColor(...INK);
      pdfText(doc, `TASK HEALTH  ·  ${num(t.done)}/${tkTotal} done  ·  ${num(t.open)} open`, M, y);
      y += 3;
      const segments: { count: number; color: [number, number, number] }[] = [
        { count: num(t.byStatus?.DONE), color: [6, 95, 70] },
        { count: num(t.byStatus?.REVIEW), color: [251, 191, 36] },
        { count: num(t.byStatus?.IN_PROGRESS), color: [14, 165, 233] },
        { count: num(t.byStatus?.BLOCKED), color: [244, 63, 94] },
        { count: num(t.byStatus?.TODO), color: [203, 213, 225] },
      ];
      let x = M;
      for (const seg of segments) {
        if (!seg.count) continue;
        const w = (seg.count / tkTotal) * W;
        doc.setFillColor(...seg.color);
        doc.rect(x, y, w, 2.6, "F");
        x += w;
      }
      y += 5;
      doc.setFont(font, "normal");
      doc.setFontSize(6.2);
      doc.setTextColor(...FAINT);
      pdfText(doc, 
        `Done ${num(t.byStatus?.DONE)}   ·   Review ${num(t.byStatus?.REVIEW)}   ·   In progress ${num(
          t.byStatus?.IN_PROGRESS
        )}   ·   To start ${num(t.byStatus?.TODO)}`,
        M,
        y
      );
      y += 5;
    }
  }


  const section = (heading: string, subtitle?: string) => {
    if (y > PAGE_H - 32) {
      doc.addPage();
      y = M;
    }
    doc.setFont(font, "bold");
    doc.setFontSize(9.5);
    doc.setTextColor(...accent);
    pdfText(doc, heading.toUpperCase(), M, y);
    y += subtitle ? 4.2 : 5;
    if (subtitle) {
      doc.setFont(font, "normal");
      doc.setFontSize(7.5);
      doc.setTextColor(...FAINT);
      pdfText(doc, subtitle, M, y);
      y += 4.5;
    }
  };

  const empty = (text: string) => {
    doc.setFont(font, "italic");
    doc.setFontSize(8);
    doc.setTextColor(...FAINT);
    pdfText(doc, text, M + 2, y + 3);
    y += 8;
  };

  // ── type breakdown ────────────────────────────────────────────────
  const kindColor = (kind: string): [number, number, number] => {
    if (kind === "GRAPHIC") return [14, 165, 233];
    if (kind === "VIDEO") return [124, 58, 237];
    if (kind === "PHOTO") return [180, 83, 9];
    if (kind === "COPY") return [16, 122, 87];
    return [100, 116, 139];
  };

  const ensureSpace = (needed: number) => {
    if (y + needed > PAGE_H - 15) {
      doc.addPage();
      y = M;
    }
  };

  // ── breakdown by type: a row of coloured tiles ─────────────────────────────
  if (summary?.byKind && Object.keys(summary.byKind).length) {
    section("Breakdown by type", report.campaignLabel ? `Campaign scope: ${report.campaignLabel}` : "Committed vs delivered across the whole project scope");
    const entries = Object.entries(summary.byKind).sort((a, b) => b[1].total - a[1].total);
    const tileGap = 2.5;
    const perRow = 5;
    for (let startIdx = 0; startIdx < entries.length; startIdx += perRow) {
      const row = entries.slice(startIdx, startIdx + perRow);
      const tileW = (W - tileGap * (row.length - 1)) / row.length;
      const tileH = 20;
      ensureSpace(tileH);
      row.forEach(([kind, bucket], i) => {
        const x = M + i * (tileW + tileGap);
        const color = kindColor(kind);
        doc.setFillColor(...CARD_BG);
        doc.setDrawColor(226, 232, 240);
        doc.roundedRect(x, y, tileW, tileH, 1.6, 1.6, "FD");
        doc.setFillColor(...color);
        doc.roundedRect(x, y, tileW, 1.6, 0.8, 0.8, "F");

        doc.setFont(font, "bold");
        doc.setFontSize(6.1);
        doc.setTextColor(...color);
        pdfText(doc, (KIND_LABEL[kind] ?? kind).toUpperCase(), x + 2.4, y + 5.6);

        doc.setFontSize(11);
        doc.setTextColor(...INK);
        pdfText(doc, `${bucket.delivered}/${bucket.total}`, x + 2.4, y + 11.3);

        const pct = bucket.total ? Math.round((bucket.delivered / bucket.total) * 100) : 0;
        doc.setFont(font, "normal");
        doc.setFontSize(5.7);
        doc.setTextColor(...FAINT);
        pdfText(doc, `${pct}% delivered · ${bucket.pending} open`, x + 2.4, y + 14.2);

        const barW = tileW - 4.8;
        doc.setFillColor(226, 232, 240);
        doc.roundedRect(x + 2.4, y + 15.9, barW, 1.5, 0.75, 0.75, "F");
        if (pct > 0) {
          doc.setFillColor(...color);
          doc.roundedRect(x + 2.4, y + 15.9, Math.max(1.5, (barW * pct) / 100), 1.5, 0.75, 0.75, "F");
        }
      });
      y += tileH + 2;
    }

    const workTypes = summary.byWorkType
      ? Object.entries(summary.byWorkType).sort((a, b) => b[1].total - a[1].total)
      : [];
    if (workTypes.length > 1) {
      const text = workTypes
        .map(([name, bucket]) => `${name} ${bucket.delivered}/${bucket.total}`)
        .join("   ·   ");
      const lines = pdfSplit(doc, `Work types: ${text}`, W - 2).slice(0, 3);
      doc.setFont(font, "normal");
      doc.setFontSize(6.3);
      doc.setTextColor(...SLATE);
      lines.forEach((line: string) => {
        ensureSpace(4);
        pdfText(doc, line, M, y);
        y += 3.4;
      });
      y += 3;
    }
  }

  // ── billing snapshot (frozen at generation; BDT totals + per-currency) ────
  if (report.billing) {
    section(
      "Billing this period",
      report.campaignLabel ? "Project-wide totals (not campaign-filtered)" : "Issued invoices and received payments in the period"
    );
    const b = report.billing;
    const rows: [string, string][] = [
      ["Invoiced", formatBDT(b.invoiced)],
      ["Collected", formatBDT(b.collected)],
      ["Outstanding", formatBDT(b.outstanding)],
    ];
    rows.forEach(([label, value], i) => {
      const x = M + i * ((W - 5) / 3);
      ensureSpace(10);
      doc.setFont(font, "normal");
      doc.setFontSize(6.5);
      doc.setTextColor(...FAINT);
      pdfText(doc, label.toUpperCase(), x, y + 2);
      doc.setFont(font, "bold");
      doc.setFontSize(10.5);
      doc.setTextColor(...INK);
      pdfText(doc, value, x, y + 7);
    });
    y += 10;
    if ((b.byCurrency?.length ?? 0) > 1) {
      doc.setFont(font, "normal");
      doc.setFontSize(6.3);
      doc.setTextColor(...SLATE);
      const line = b.byCurrency!.map((c) => `${c.currency}: ${formatBDT(c.invoiced)} invoiced · ${formatBDT(c.collected)} collected`).join("   ·   ");
      for (const l of pdfSplit(doc, line, W - 2)) {
        ensureSpace(4);
        pdfText(doc, l, M, y);
        y += 3.4;
      }
    }
    y += 2;
  }

  // ── delivered / pending: two compact cards per row ─────────────────────────
  const workCardGap = 3;
  const workCardW = (W - workCardGap) / 2;

  const drawWorkCard = (
    item: ReportDeliverableItem,
    x: number,
    top: number,
    width: number,
    delivered: boolean
  ) => {
    const h = 11.2;
    doc.setFillColor(...CARD_BG);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(x, top, width, h, 1.3, 1.3, "FD");
    const stripe: [number, number, number] = delivered ? [6, 95, 70] : [251, 191, 36];
    doc.setFillColor(...stripe);
    doc.roundedRect(x, top, 1.3, h, 0.65, 0.65, "F");

    doc.setFont(font, "bold");
    doc.setFontSize(5.7);
    doc.setTextColor(...kindColor(item.kind ?? "OTHER"));
    pdfText(doc, KIND_LABEL[item.kind ?? "OTHER"] ?? "Other", x + width - 2.4, top + 3.7, {
      align: "right",
    });

    doc.setFontSize(7.4);
    doc.setTextColor(...INK);
    const titleLines = pdfSplit(doc, item.topic || item.title, width - 20);
    pdfText(doc, String(titleLines[0] ?? ""), x + 3, top + 3.5);

    doc.setFont(font, "normal");
    doc.setFontSize(5.7);
    doc.setTextColor(...FAINT);
    const meta1 = [item.campaignName, item.ownerName ? `owner ${item.ownerName}` : null]
      .filter(Boolean)
      .join("   ·   ");
    if (meta1) {
      const first = pdfSplit(doc, meta1, width - 5)[0];
      pdfText(doc, String(first ?? ""), x + 3, top + 6.8);
    }

    const shootText = item.shootDays
      ? `shot ${(item.shoots ?? []).map((s) => shortDay(s.date)).join(", ")}`
      : item.plannedShootDays
        ? `${item.plannedShootDays} shoot day${item.plannedShootDays === 1 ? "" : "s"} planned`
        : null;
    const meta2 = delivered
      ? [
          item.completedAt ? `delivered ${shortDay(item.completedAt)}` : null,
          item.publishAt ? `live ${shortDay(item.publishAt)}` : null,
          item.tasksTotal ? `${item.tasksDone ?? 0}/${item.tasksTotal} tasks` : null,
          shootText,
        ]
          .filter(Boolean)
          .join("   ·   ")
      : [
          item.dueDate ? `due ${shortDay(item.dueDate)}` : null,
          item.tasksTotal ? `${item.tasksDone ?? 0}/${item.tasksTotal} tasks` : null,
          shootText,
        ]
          .filter(Boolean)
          .join("   ·   ");
    if (meta2) {
      const second = pdfSplit(doc, meta2, width - 5)[0];
      pdfText(doc, String(second ?? ""), x + 3, top + 9.5);
    }
  };

  const renderItemGrid = (items: ReportDeliverableItem[], delivered: boolean) => {
    for (let i = 0; i < items.length; i += 2) {
      ensureSpace(14);
      if (items[i + 1]) {
        drawWorkCard(items[i], M, y, workCardW, delivered);
        drawWorkCard(items[i + 1], M + workCardW + workCardGap, y, workCardW, delivered);
      } else {
        // A lone last card uses the full width instead of leaving half a row blank.
        drawWorkCard(items[i], M, y, W, delivered);
      }
      y += 12.7;
    }
    y += 1.5;
  };

  // The chosen grouping must be visible: bucket items (campaigns by ID) with
  // a heading per bucket. Previously groupBy was stored but never rendered.
  const groupPdfItems = (items: ReportDeliverableItem[]) => {
    const gb = report.groupBy ?? "CAMPAIGN";
    if (gb === "NONE") return [{ label: "", items }];
    const labelOf = (item: ReportDeliverableItem) => {
      if (gb === "KIND") return KIND_LABEL[item.kind ?? "OTHER"] ?? "Other";
      if (gb === "WORK_TYPE") return item.workTypeName ?? KIND_LABEL[item.kind ?? "OTHER"] ?? "Other";
      if (gb === "CHANNEL") return item.channel ? item.channel.replace(/_/g, " ") : "No channel";
      if (gb === "DATE") return item.publishAt ?? item.dueDate ?? "No date";
      if (gb === "OWNER") return item.ownerName ?? "Unassigned";
      return item.campaignName ?? "No campaign";
    };
    const map = new Map<string, { label: string; items: ReportDeliverableItem[] }>();
    for (const item of items) {
      const label = labelOf(item);
      const key = gb === "CAMPAIGN" ? (item.campaignId ?? "__none") : label;
      const bucket = map.get(key) ?? { label, items: [] };
      bucket.items.push(item);
      map.set(key, bucket);
    }
    return [...map.values()];
  };

  const renderGroupedGrid = (items: ReportDeliverableItem[], delivered: boolean) => {
    for (const g of groupPdfItems(items)) {
      if (g.label) {
        ensureSpace(7);
        doc.setFont(font, "bold");
        doc.setFontSize(7);
        doc.setTextColor(...SLATE);
        pdfText(doc, `${g.label} · ${g.items.length}`, M, y + 2.5);
        y += 5.5;
      }
      renderItemGrid(g.items, delivered);
    }
  };

  const completedItems = report.completed ?? [];
  section("Delivered this period", `${completedItems.length} item(s)`);
  if (!completedItems.length) empty("Nothing marked delivered in this period.");
  else renderGroupedGrid(completedItems, true);

  const pendingItems = report.pending ?? [];
  section("Pending / in progress", `${pendingItems.length} item(s)`);
  if (!pendingItems.length) empty("No open items - everything committed has shipped.");
  else renderGroupedGrid(pendingItems, false);

  // ── shoots: two compact call-sheet cards per row ───────────────────────────
  const shoots = report.shoots ?? [];
  section(
    "Shoots in this period",
    summary?.shoots
      ? `${summary.shoots.count} shoot(s)  ·  ${summary.shoots.fullDays} full day  ·  ${
          summary.shoots.halfDays
        } half day  ·  ${summary.shoots.crewCount} crew  ·  ${
          summary.shoots.equipmentCount
        } equipment${
          summary.shoots.deliverablesCovered
            ? `  ·  ${summary.shoots.deliverablesCovered} deliverable(s) covered`
            : ""
        }`
      : `${shoots.length} shoot(s)`
  );
  if (!shoots.length) {
    empty("No production days in this period.");
  } else {
    const shootPrep = (shoot: (typeof shoots)[number], width: number) => {
      const crew = (shoot.crew ?? []).map(
        (c) => `${c.role.replace(/_/g, " ").toLowerCase()}: ${c.name}${c.isConfirmed ? " (confirmed)" : ""}`
      );
      const gear = (shoot.equipment ?? []).join(", ");
      const notes = [crew.join("   ·   "), gear ? `Gear: ${gear}` : null]
        .filter(Boolean)
        .join("\n");
      const noteLines = notes ? pdfSplit(doc, notes, width - 5) : [];
      const capped = noteLines.length > 5 ? [...noteLines.slice(0, 4), "…"] : noteLines;
      return { lines: capped, h: 10.8 + capped.length * 2.95 };
    };

    const drawShootCard = (
      shoot: (typeof shoots)[number],
      prep: { lines: string[]; h: number },
      x: number,
      top: number,
      width: number
    ) => {
      doc.setFillColor(...CARD_BG);
      doc.setDrawColor(226, 232, 240);
      doc.roundedRect(x, top, width, prep.h, 1.4, 1.4, "FD");
      doc.setFillColor(124, 58, 237);
      doc.roundedRect(x, top, 1.3, prep.h, 0.65, 0.65, "F");

      doc.setFont(font, "bold");
      doc.setFontSize(7.4);
      doc.setTextColor(...INK);
      const title = pdfSplit(doc, String(shoot.title ?? "Shoot"), width - 6)[0];
      pdfText(doc, String(title ?? ""), x + 3, top + 3.5);

      doc.setFont(font, "normal");
      doc.setFontSize(5.7);
      doc.setTextColor(...FAINT);
      const meta = `${day(shoot.date)}${
        shoot.endDate ? ` - ${day(shoot.endDate)}` : ""
      }   ·   ${shoot.duration === "FULL_DAY" ? "full day" : "half day"}${
        shoot.callTime ? `   ·   ${shoot.callTime}${shoot.wrapTime ? `-${shoot.wrapTime}` : ""}` : ""
      }   ·   ${shoot.location ?? "location TBC"}`;
      pdfText(doc, pdfSplit(doc, meta, width - 6)[0] ?? "", x + 3, top + 6.6);

      if (prep.lines.length) {
        doc.setTextColor(...SLATE);
        prep.lines.forEach((line, i) => {
          pdfText(doc, line, x + 3, top + 9.8 + i * 2.95);
        });
      }
    };

    for (let i = 0; i < shoots.length; i += 2) {
      if (!shoots[i + 1]) {
        // Last call-sheet alone: give it the whole row.
        const solo = shootPrep(shoots[i], W);
        ensureSpace(solo.h + 2);
        drawShootCard(shoots[i], solo, M, y, W);
        y += solo.h + 3;
        continue;
      }
      const left = shootPrep(shoots[i], workCardW);
      const right = shootPrep(shoots[i + 1], workCardW);
      const rowH = Math.max(left.h, right.h);
      ensureSpace(rowH + 2);
      // Equal heights keep the two cards visually aligned.
      drawShootCard(shoots[i], { ...left, h: rowH }, M, y, workCardW);
      drawShootCard(shoots[i + 1], { ...right, h: rowH }, M + workCardW + workCardGap, y, workCardW);
      y += rowH + 3;
    }
    y += 1;
  }

  if (report.pmNotes?.trim()) {
    section("Notes from the project lead");
    const lines = pdfSplit(doc, report.pmNotes.trim(), W - 10);
    const noteCardH = lines.length * 3.9 + 8;
    if (y + noteCardH <= PAGE_H - 12) {
      doc.setFillColor(...CARD_BG);
      doc.setDrawColor(226, 232, 240);
      doc.roundedRect(M, y - 2, W, noteCardH, 2, 2, "FD");
      doc.setFillColor(...accent);
      doc.roundedRect(M, y - 2, 1.4, noteCardH, 0.7, 0.7, "F");
      doc.setFont(font, "normal");
      doc.setFontSize(8);
      doc.setTextColor(...SLATE);
      lines.forEach((line: string, i: number) => {
        pdfText(doc, line, M + 5, y + 4 + i * 3.9);
      });
      y += noteCardH + 3;
    } else {
      for (const line of lines) {
        if (y > PAGE_H - 20) {
          doc.addPage();
          y = M;
        }
        doc.setFont(font, "normal");
        doc.setFontSize(8);
        doc.setTextColor(...SLATE);
        pdfText(doc, line, M + 1, y);
        y += 3.9;
      }
    }
  }

  // ── footers ───────────────────────────────────────────────────────
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    doc.setFont(font, "normal");
    doc.setFontSize(6.8);
    doc.setTextColor(...FAINT);
    const pageLabel = `Page ${p} of ${pages}`;
    const room = W - pdfWidth(doc, pageLabel) - 6;
    pdfText(doc, fitTextToWidth(doc, `${project.name} — ${report.title}`, room), M, PAGE_H - 8);
    pdfText(doc, pageLabel, RM, PAGE_H - 8, { align: "right" });
  }

  return doc;
}
