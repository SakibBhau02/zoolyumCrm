import type { DeliverableChannel, DeliverableKind } from "@/lib/types";

/** Broad production family — the first step of the deliverable picker. */
export const KINDS: { value: DeliverableKind; label: string }[] = [
  { value: "GRAPHIC", label: "Graphic" },
  { value: "VIDEO", label: "Video" },
  { value: "PHOTO", label: "Photo" },
  { value: "COPY", label: "Copy" },
  { value: "OTHER", label: "Other" },
];

export const KIND_LABEL: Record<string, string> = Object.fromEntries(
  KINDS.map((k) => [k.value, k.label])
);

export const KIND_STYLE: Record<string, string> = {
  GRAPHIC: "border-sky-500/30 bg-sky-500/10 text-sky-600 dark:text-sky-400",
  VIDEO: "border-violet-500/30 bg-violet-500/10 text-violet-600 dark:text-violet-400",
  PHOTO: "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400",
  COPY: "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
  OTHER: "border-border bg-muted/60 text-muted-foreground",
};

/** Second axis — where the asset actually ships. */
export const CHANNELS: { value: DeliverableChannel; label: string }[] = [
  { value: "SOCIAL", label: "Social" },
  { value: "WEBSITE", label: "Website" },
  { value: "PRINT", label: "Print" },
  { value: "APP", label: "App" },
  { value: "EMAIL", label: "Email" },
  { value: "OOH", label: "Out-of-home" },
  { value: "INTERNAL", label: "Internal" },
];

export const CHANNEL_LABEL: Record<string, string> = Object.fromEntries(
  CHANNELS.map((c) => [c.value, c.label])
);

export const CHANNEL_STYLE: Record<string, string> = {
  SOCIAL: "border-fuchsia-500/30 bg-fuchsia-500/10 text-fuchsia-600 dark:text-fuchsia-400",
  WEBSITE: "border-sky-500/30 bg-sky-500/10 text-sky-600 dark:text-sky-400",
  PRINT: "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400",
  APP: "border-indigo-500/30 bg-indigo-500/10 text-indigo-600 dark:text-indigo-400",
  EMAIL: "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
  OOH: "border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400",
  INTERNAL: "border-border bg-muted/60 text-muted-foreground",
};

/** `2026-12-12` from any ISO timestamp, without a timezone shift. */
export const dayKeyOf = (value?: string | null) => (value ? String(value).slice(0, 10) : "");
