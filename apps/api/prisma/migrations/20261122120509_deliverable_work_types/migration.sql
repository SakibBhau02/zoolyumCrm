-- CreateEnum
CREATE TYPE "DeliverableChannel" AS ENUM ('SOCIAL', 'WEBSITE', 'PRINT', 'APP', 'EMAIL', 'OOH', 'INTERNAL');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "ReportGrouping" ADD VALUE 'WORK_TYPE';
ALTER TYPE "ReportGrouping" ADD VALUE 'CHANNEL';
ALTER TYPE "ReportGrouping" ADD VALUE 'DATE';

-- AlterTable
ALTER TABLE "ProjectDeliverable" ADD COLUMN     "channel" "DeliverableChannel",
ADD COLUMN     "plannedShootDays" INTEGER,
ADD COLUMN     "platforms" "Platform"[] DEFAULT ARRAY[]::"Platform"[],
ADD COLUMN     "publishAt" DATE,
ADD COLUMN     "workTypeId" TEXT;

-- CreateTable
CREATE TABLE "ShootDeliverable" (
    "shootId" TEXT NOT NULL,
    "deliverableId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShootDeliverable_pkey" PRIMARY KEY ("shootId","deliverableId")
);

-- CreateTable
CREATE TABLE "DeliverableType" (
    "id" TEXT NOT NULL,
    "kind" "DeliverableKind" NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "defaultChannel" "DeliverableChannel",
    "defaultShootDays" INTEGER,
    "unit" TEXT NOT NULL DEFAULT 'piece',
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DeliverableType_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ShootDeliverable_deliverableId_idx" ON "ShootDeliverable"("deliverableId");

-- CreateIndex
CREATE UNIQUE INDEX "DeliverableType_slug_key" ON "DeliverableType"("slug");

-- CreateIndex
CREATE INDEX "DeliverableType_kind_sortOrder_idx" ON "DeliverableType"("kind", "sortOrder");

-- CreateIndex
CREATE INDEX "DeliverableType_isActive_idx" ON "DeliverableType"("isActive");

-- CreateIndex
CREATE INDEX "ProjectDeliverable_publishAt_idx" ON "ProjectDeliverable"("publishAt");

-- CreateIndex
CREATE INDEX "ProjectDeliverable_workTypeId_idx" ON "ProjectDeliverable"("workTypeId");

-- AddForeignKey
ALTER TABLE "ProjectDeliverable" ADD CONSTRAINT "ProjectDeliverable_workTypeId_fkey" FOREIGN KEY ("workTypeId") REFERENCES "DeliverableType"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShootDeliverable" ADD CONSTRAINT "ShootDeliverable_shootId_fkey" FOREIGN KEY ("shootId") REFERENCES "Shoot"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShootDeliverable" ADD CONSTRAINT "ShootDeliverable_deliverableId_fkey" FOREIGN KEY ("deliverableId") REFERENCES "ProjectDeliverable"("id") ON DELETE CASCADE ON UPDATE CASCADE;
