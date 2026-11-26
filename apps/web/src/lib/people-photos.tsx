"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { apiFetch, getToken } from "./api";
import { useAuth } from "./auth";

/**
 * Name → profile photo, fetched once and shared by every avatar.
 *
 * Avatars are rendered in ~80 places (task boards, comments, calendar, control
 * panel, invoices…) and most of those payloads only carry a person's name. A
 * single lookup table means an uploaded photo shows up everywhere that person
 * appears — including places nobody remembered to wire a `photoUrl` through —
 * instead of leaving a stray "SC" badge next to their real photo.
 */
export type PersonPhoto = { src: string; jxl?: string | null };

const Ctx = createContext<{ get: (name?: string | null) => PersonPhoto | null; refresh: () => void }>({
  get: () => null,
  refresh: () => {},
});

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

export function PeoplePhotosProvider({ children }: { children: React.ReactNode }) {
  const [map, setMap] = useState<Map<string, PersonPhoto>>(new Map());
  const { user } = useAuth();
  const userId = user?.id ?? null;

  const load = useCallback(async () => {
    if (typeof window === "undefined" || !getToken()) return;
    try {
      const list = await apiFetch<any[]>("/people/employees");
      const next = new Map<string, PersonPhoto>();
      for (const e of list ?? []) {
        if (!e?.name || !e?.photoUrl) continue;
        next.set(norm(e.name), { src: e.photoUrl, jxl: e.photoJxlUrl ?? null });
      }
      setMap(next);
    } catch {
      // Signed out, offline or no access — initials remain the fallback.
    }
  }, []);

  useEffect(() => {
    // Sign-in happens client-side, so a provider mounted on /login has no token
    // yet; reload whenever the session identity changes.
    if (userId) void load();
    else setMap(new Map());
    // A photo can be uploaded in another tab (HR editing the directory).
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [load, userId]);

  const value = useMemo(
    () => ({
      get: (name?: string | null) => (name ? map.get(norm(name)) ?? null : null),
      refresh: () => void load(),
    }),
    [map, load]
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const usePersonPhotos = () => useContext(Ctx);
