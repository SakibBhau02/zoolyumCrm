import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { CacheService } from "../cache/cache.service";
import { addDays, dateOnly, dateToDay, isDayKey, isRealDay, todayKey } from "./calendar.utils";

/**
 * Campaigns and ad flights — the "which ad runs on which day" half of the
 * calendar. Flights are planning records; AdInsight rows remain the measured
 * truth, so planned vs actual can be compared without duplicating spend data.
 */
@Injectable()
export class CalendarAdsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService
  ) {}

  private async invalidate() {
    await this.cache.delPattern("cal:*");
    await this.cache.del("dashboard:overview");
  }

  private readonly PLATFORMS = [
    "FACEBOOK",
    "INSTAGRAM",
    "LINKEDIN",
    "TIKTOK",
    "X",
    "YOUTUBE",
    "GOOGLE_BUSINESS",
    "PINTEREST",
    "THREADS",
  ];

  private assertRange(start: string, end: string) {
    if (!isRealDay(start) || !isRealDay(end)) {
      throw new BadRequestException("Start and end dates must be real YYYY-MM-DD days");
    }
    if (start > end) throw new BadRequestException("End date cannot be before the start date");
  }

  private assertPlatform(platform: unknown) {
    if (!this.PLATFORMS.includes(String(platform))) {
      throw new BadRequestException("Unknown platform");
    }
  }

  private assertBudget(value: unknown, label: string) {
    if (value === null || value === undefined || value === "") return;
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0) throw new BadRequestException(`${label} must be zero or more`);
  }

  private readonly CAMPAIGN_STATUSES = ["PLAN", "ACTIVE", "PAUSED", "COMPLETED", "ARCHIVED"];
  private readonly FLIGHT_STATUSES = ["PLANNED", "LIVE", "PAUSED", "ENDED", "CANCELLED"];

  private assertStatus(value: unknown, allowed: string[], label: string) {
    if (value === undefined || value === null || value === "") return;
    if (!allowed.includes(String(value))) {
      throw new BadRequestException(`${label} must be one of: ${allowed.join(", ")}`);
    }
  }

  private assertCurrency(value: unknown) {
    if (value === undefined || value === null || value === "") return;
    if (!/^[A-Z]{3}$/.test(String(value))) throw new BadRequestException("Currency must be a 3-letter code like BDT");
  }

  /** A campaign/flight must never point at another client's project or
   *  campaign — the UI filters pickers by client, but the API must not trust
   *  that (live probe: cross-client campaign created with 201). */
  private async assertClientExists(clientId: string) {
    const c = await this.prisma.client.findUnique({ where: { id: clientId }, select: { id: true } });
    if (!c) throw new BadRequestException("Client not found");
  }

  private async assertProjectOfClient(projectId: unknown, clientId: string) {
    if (!projectId) return;
    const p = await this.prisma.project.findUnique({ where: { id: String(projectId) }, select: { clientId: true } });
    if (!p) throw new BadRequestException("Project not found");
    if (p.clientId !== clientId) throw new BadRequestException("This project belongs to a different client");
  }

  private async assertCampaignOfClient(campaignId: unknown, clientId: string) {
    if (!campaignId) return;
    const c = await this.prisma.campaign.findUnique({ where: { id: String(campaignId) }, select: { clientId: true } });
    if (!c) throw new BadRequestException("Campaign not found");
    if (c.clientId !== clientId) throw new BadRequestException("This campaign belongs to a different client");
  }

  async campaigns(params: { clientId?: string; from?: string; to?: string }) {
    return this.prisma.campaign.findMany({
      where: {
        ...(params.clientId ? { clientId: params.clientId } : {}),
        ...(isDayKey(params.from) ? { endDate: { gte: dateOnly(params.from) } } : {}),
        ...(isDayKey(params.to) ? { startDate: { lte: dateOnly(params.to) } } : {}),
      },
      include: {
        client: { select: { id: true, companyName: true, calendarColor: true } },
        project: { select: { id: true, name: true } },
        _count: { select: { posts: true, flights: true } },
      },
      orderBy: { startDate: "desc" },
      take: 200,
    });
  }

  async createCampaign(dto: any) {
    if (!dto.clientId || !String(dto.name ?? "").trim()) {
      throw new BadRequestException("Client and name are required");
    }
    if (!isRealDay(dto.startDate) || !isRealDay(dto.endDate)) throw new BadRequestException("Start and end dates are required");
    this.assertRange(dto.startDate, dto.endDate);
    this.assertBudget(dto.totalBudget, "Total budget");
    this.assertStatus(dto.status, this.CAMPAIGN_STATUSES, "Campaign status");
    this.assertCurrency(dto.currency);
    await this.assertClientExists(dto.clientId);
    await this.assertProjectOfClient(dto.projectId, dto.clientId);
    const platforms = Array.isArray(dto.platforms) ? dto.platforms : [];
    for (const p of platforms) this.assertPlatform(p);
    const created = await this.prisma.campaign.create({
      data: {
        clientId: dto.clientId,
        projectId: dto.projectId || null,
        name: String(dto.name).trim(),
        objective: dto.objective ?? null,
        status: dto.status ?? "PLAN",
        startDate: dateOnly(dto.startDate),
        endDate: dateOnly(dto.endDate),
        totalBudget: dto.totalBudget != null ? Number(dto.totalBudget) : null,
        currency: dto.currency ?? "BDT",
        briefLink: dto.briefLink ?? null,
        ownerId: dto.ownerId ?? null,
        color: dto.color ?? null,
        platforms,
        notes: dto.notes ?? null,
      },
    });
    await this.invalidate();
    return created;
  }

  async updateCampaign(id: string, dto: any) {
    const exists = await this.prisma.campaign.findUnique({ where: { id } });
    if (!exists) throw new NotFoundException("Campaign not found");
    const data: any = {};
    for (const k of ["name", "objective", "status", "totalBudget", "currency", "briefLink", "ownerId", "color", "platforms", "notes", "projectId"]) {
      if (dto[k] !== undefined) data[k] = dto[k];
    }
    if (dto.startDate !== undefined) {
      if (!isRealDay(dto.startDate)) throw new BadRequestException("Invalid start date");
      data.startDate = dateOnly(dto.startDate);
    }
    if (dto.endDate !== undefined) {
      if (!isRealDay(dto.endDate)) throw new BadRequestException("Invalid end date");
      data.endDate = dateOnly(dto.endDate);
    }
    const nextStart = dto.startDate ?? dateToDay(exists.startDate)!;
    const nextEnd = dto.endDate ?? dateToDay(exists.endDate)!;
    this.assertRange(nextStart, nextEnd);
    if (dto.totalBudget !== undefined) this.assertBudget(dto.totalBudget, "Total budget");
    this.assertStatus(dto.status, this.CAMPAIGN_STATUSES, "Campaign status");
    this.assertCurrency(dto.currency);
    if (dto.projectId !== undefined) await this.assertProjectOfClient(dto.projectId, exists.clientId);
    if (dto.platforms !== undefined) {
      if (!Array.isArray(dto.platforms)) throw new BadRequestException("Platforms must be a list");
      for (const p of dto.platforms) this.assertPlatform(p);
    }
    const updated = await this.prisma.campaign.update({ where: { id }, data });
    await this.invalidate();
    return updated;
  }

  async getCampaign(id: string) {
    const row = await this.prisma.campaign.findUnique({
      where: { id },
      include: {
        client: { select: { id: true, companyName: true } },
        project: { select: { id: true, name: true } },
        _count: { select: { posts: true, flights: true, deliverables: true } },
      },
    });
    if (!row) throw new NotFoundException("Campaign not found");
    return row;
  }

  async getFlight(id: string) {
    const row = await this.prisma.adFlight.findUnique({
      where: { id },
      include: {
        client: { select: { id: true, companyName: true } },
        campaign: { select: { id: true, name: true } },
        project: { select: { id: true, name: true } },
      },
    });
    if (!row) throw new NotFoundException("Flight not found");
    const days = Math.max(1, Math.round((row.endDate.getTime() - row.startDate.getTime()) / 86_400_000) + 1);
    const plannedSpend = row.totalBudget != null ? Number(row.totalBudget) : Number(row.dailyBudget ?? 0) * days;
    return { ...row, days, plannedSpend, actualSpend: 0 };
  }

  async deleteCampaign(id: string) {
    await this.prisma.campaign.delete({ where: { id } }).catch(() => {
      throw new NotFoundException("Campaign not found");
    });
    await this.invalidate();
    return { ok: true };
  }

  async flights(params: { clientId?: string; campaignId?: string; from?: string; to?: string }) {
    const rows = await this.prisma.adFlight.findMany({
      where: {
        ...(params.clientId ? { clientId: params.clientId } : {}),
        ...(params.campaignId ? { campaignId: params.campaignId } : {}),
        ...(isDayKey(params.from) ? { endDate: { gte: dateOnly(params.from) } } : {}),
        ...(isDayKey(params.to) ? { startDate: { lte: dateOnly(params.to) } } : {}),
      },
      include: {
        client: { select: { id: true, companyName: true, calendarColor: true } },
        campaign: { select: { id: true, name: true } },
      },
      orderBy: { startDate: "desc" },
      take: 300,
    });

    // Actual spend per flight. This used to assign the client's ENTIRE
    // insight spend to every flight (double-counting on screen). Actuals now
    // resolve only via the flight's externalCampaignId → synced AdCampaign
    // (externalId), clipped to the flight's own dates. Flights without that
    // link report 0 — unknown, not "everything".
    const externals = [...new Set(rows.map((f) => f.externalCampaignId).filter(Boolean))] as string[];
    const spendRows: { campaignId: string; date: Date; spend: unknown }[] = [];
    const idsByExternal = new Map<string, Set<string>>();
    if (externals.length) {
      const synced = await this.prisma.adCampaign.findMany({
        where: { externalId: { in: externals } },
        select: { id: true, externalId: true },
      });
      for (const c of synced) {
        if (!idsByExternal.has(c.externalId)) idsByExternal.set(c.externalId, new Set());
        idsByExternal.get(c.externalId)!.add(c.id);
      }
      const campaignIds = [...new Set(synced.map((c) => c.id))];
      if (campaignIds.length) {
        const minStart = rows.reduce((m, f) => (f.startDate < m ? f.startDate : m), rows[0].startDate);
        const maxEnd = rows.reduce((m, f) => (f.endDate > m ? f.endDate : m), rows[0].endDate);
        const insights = await this.prisma.adInsight.findMany({
          where: { campaignId: { in: campaignIds }, date: { gte: minStart, lte: maxEnd } },
          select: { campaignId: true, date: true, spend: true },
          take: 10000,
        });
        for (const i of insights) spendRows.push({ campaignId: i.campaignId!, date: i.date, spend: i.spend });
      }
    }

    return rows.map((f) => {
      const days = Math.max(
        1,
        Math.round((f.endDate.getTime() - f.startDate.getTime()) / 86_400_000) + 1
      );
      // A total budget is the plan when set; daily×days is only the fallback.
      const planned = f.totalBudget != null ? Number(f.totalBudget) : Number(f.dailyBudget ?? 0) * days;
      let actual = 0;
      const ids = f.externalCampaignId ? idsByExternal.get(f.externalCampaignId) : undefined;
      if (ids) {
        for (const s of spendRows) {
          if (ids.has(s.campaignId) && s.date >= f.startDate && s.date <= f.endDate) actual += Number(s.spend ?? 0);
        }
      }
      return { ...f, days, plannedSpend: planned, actualSpend: Math.round(actual * 100) / 100 };
    });
  }

  async createFlight(dto: any) {
    if (!dto.clientId || !String(dto.name ?? "").trim() || !dto.platform) {
      throw new BadRequestException("Client, name and platform are required");
    }
    if (!isRealDay(dto.startDate) || !isRealDay(dto.endDate)) throw new BadRequestException("Start and end dates are required");
    this.assertRange(dto.startDate, dto.endDate);
    this.assertPlatform(dto.platform);
    this.assertBudget(dto.dailyBudget, "Daily budget");
    this.assertBudget(dto.totalBudget, "Total budget");
    this.assertStatus(dto.status, this.FLIGHT_STATUSES, "Flight status");
    this.assertCurrency(dto.currency);
    await this.assertClientExists(dto.clientId);
    await this.assertCampaignOfClient(dto.campaignId, dto.clientId);
    await this.assertProjectOfClient(dto.projectId, dto.clientId);
    const created = await this.prisma.adFlight.create({
      data: {
        clientId: dto.clientId,
        campaignId: dto.campaignId || null,
        projectId: dto.projectId || null,
        name: String(dto.name).trim(),
        platform: dto.platform,
        objective: dto.objective ?? null,
        startDate: dateOnly(dto.startDate),
        endDate: dateOnly(dto.endDate),
        dailyBudget: dto.dailyBudget != null ? Number(dto.dailyBudget) : null,
        totalBudget: dto.totalBudget != null ? Number(dto.totalBudget) : null,
        currency: dto.currency ?? "BDT",
        status: dto.status ?? "PLANNED",
        creativeNote: dto.creativeNote ?? null,
        adAccountId: dto.adAccountId ?? null,
        externalCampaignId: dto.externalCampaignId ?? null,
        ownerId: dto.ownerId ?? null,
      },
    });
    await this.invalidate();
    return created;
  }

  async updateFlight(id: string, dto: any) {
    const exists = await this.prisma.adFlight.findUnique({ where: { id } });
    if (!exists) throw new NotFoundException("Flight not found");
    const data: any = {};
    for (const k of [
      "name",
      "platform",
      "objective",
      "dailyBudget",
      "totalBudget",
      "currency",
      "status",
      "creativeNote",
      "adAccountId",
      "externalCampaignId",
      "ownerId",
      "campaignId",
      "projectId",
    ]) {
      if (dto[k] !== undefined) data[k] = dto[k] === "" ? null : dto[k];
    }
    if (dto.startDate !== undefined) {
      if (!isRealDay(dto.startDate)) throw new BadRequestException("Invalid start date");
      data.startDate = dateOnly(dto.startDate);
    }
    if (dto.endDate !== undefined) {
      if (!isRealDay(dto.endDate)) throw new BadRequestException("Invalid end date");
      data.endDate = dateOnly(dto.endDate);
    }
    this.assertRange(dto.startDate ?? dateToDay(exists.startDate)!, dto.endDate ?? dateToDay(exists.endDate)!);
    if (dto.platform !== undefined) this.assertPlatform(dto.platform);
    if (dto.dailyBudget !== undefined) this.assertBudget(dto.dailyBudget, "Daily budget");
    if (dto.totalBudget !== undefined) this.assertBudget(dto.totalBudget, "Total budget");
    this.assertStatus(dto.status, this.FLIGHT_STATUSES, "Flight status");
    this.assertCurrency(dto.currency);
    if (dto.campaignId !== undefined) await this.assertCampaignOfClient(dto.campaignId, exists.clientId);
    if (dto.projectId !== undefined) await this.assertProjectOfClient(dto.projectId, exists.clientId);
    const updated = await this.prisma.adFlight.update({ where: { id }, data });
    await this.invalidate();
    return updated;
  }

  async deleteFlight(id: string) {
    await this.prisma.adFlight.delete({ where: { id } }).catch(() => {
      throw new NotFoundException("Flight not found");
    });
    await this.invalidate();
    return { ok: true };
  }

  /** Gantt payload: campaigns and flights as span bars. */
  async timeline(params: { clientId?: string; from?: string; to?: string }) {
    const [campaigns, flights] = await Promise.all([
      this.campaigns(params),
      this.flights(params),
    ]);
    return {
      campaigns: campaigns.map((c) => ({
        id: c.id,
        clientId: c.clientId,
        clientName: c.client?.companyName,
        name: c.name,
        status: c.status,
        start: dateToDay(c.startDate),
        end: dateToDay(c.endDate),
        color: c.color ?? c.client?.calendarColor ?? "#7C3AED",
        platforms: c.platforms,
        posts: c._count?.posts ?? 0,
        // Edit-form prefill fields (timeline bar click → edit)
        totalBudget: c.totalBudget != null ? Number(c.totalBudget) : null,
        objective: c.objective,
        projectId: c.projectId,
        notes: c.notes,
      })),
      flights: flights.map((f) => ({
        id: f.id,
        clientId: f.clientId,
        clientName: f.client?.companyName,
        campaignName: f.campaign?.name,
        name: f.name,
        platform: f.platform,
        status: f.status,
        start: dateToDay(f.startDate),
        end: dateToDay(f.endDate),
        plannedSpend: f.plannedSpend,
        actualSpend: f.actualSpend,
      })),
    };
  }
}

