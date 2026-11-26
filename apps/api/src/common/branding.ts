/**
 * Branding is a workspace-wide singleton, but nothing in the schema enforced
 * that: every save used `findFirst()` without an order, so repeated saves (and
 * concurrent ones) left several `BrandingConfig` rows behind. Postgres is free
 * to return any of them, so a save could land on one row while the next read
 * picked another — the UI looked like "the bank details never save".
 *
 * Every reader goes through here: newest row wins, deterministically.
 */
export const BRANDING_ORDER = { updatedAt: "desc" } as const;

export function getBrandingConfig(prisma: any) {
  return prisma.brandingConfig.findFirst({ orderBy: BRANDING_ORDER });
}

/**
 * The signer block copied onto an invoice when it is created.
 *
 * Invoices are documents: once one is sent, replacing the workspace signature
 * must not change what that customer already received. Every invoice therefore
 * stores its own copy of the signature image + signer name/title at creation
 * time, and the PDF/print view prefers those columns over live branding.
 */
export async function getSignerSnapshot(prisma: any) {
  const branding = await getBrandingConfig(prisma).catch(() => null);
  return {
    signatureImageUrl: branding?.signatureImageUrl ?? null,
    signerName: branding?.authorizedSignerName ?? null,
    signerTitle: branding?.authorizedSignerTitle ?? null,
  };
}
