-- Each invoice keeps the signature that was live when it was created, so
-- uploading a new signature later never rewrites documents already sent.
ALTER TABLE "Invoice"
  ADD COLUMN "signatureImageUrl" TEXT,
  ADD COLUMN "signerName" TEXT,
  ADD COLUMN "signerTitle" TEXT;

-- Invoices written before this feature existed inherit the signature that is
-- on file right now, so no customer-facing document loses its stamp.
UPDATE "Invoice" AS i
SET "signatureImageUrl" = b."signatureImageUrl",
    "signerName" = b."authorizedSignerName",
    "signerTitle" = b."authorizedSignerTitle"
FROM (
  SELECT "signatureImageUrl", "authorizedSignerName", "authorizedSignerTitle"
  FROM "BrandingConfig"
  ORDER BY "updatedAt" DESC
  LIMIT 1
) AS b
WHERE b."signatureImageUrl" IS NOT NULL;
