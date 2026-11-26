"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Crop, Loader2, RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import { Btn } from "@/components/table";
import { Modal } from "@/components/ui";
import { cn } from "@/components/shared";

/**
 * Square photo editor: zoom in/out and drag to choose what the avatar shows.
 *
 * Every place a face is displayed uses `object-cover` in a circle, so the crop
 * has to be decided here — otherwise a wide group photo silently centres on
 * the middle of the frame and the person is cut off. The exported file is a
 * 1024px square WebP; the server still re-encodes it to its own sizes.
 */
const BOX = 280; // on-screen preview, px
const OUT = 1024; // exported square, px

export function ImageCropModal({
  file,
  open,
  onCancel,
  onDone,
  title = "Adjust photo",
}: {
  file: File | null;
  open: boolean;
  onCancel: () => void;
  onDone: (file: File) => void;
  title?: string;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const drag = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    if (!file) {
      setUrl(null);
      return;
    }
    const next = URL.createObjectURL(file);
    setUrl(next);
    setZoom(1);
    setPos({ x: 0, y: 0 });
    setErr(null);
    return () => URL.revokeObjectURL(next);
  }, [file]);

  // Pan is only meaningful while the picture overflows the box; clamp so the
  // frame can never be dragged past an edge and show empty space.
  const limit = Math.max(0, ((zoom - 1) * BOX) / 2);
  const clamp = useCallback(
    (p: { x: number; y: number }) => ({
      x: Math.max(-limit, Math.min(limit, p.x)),
      y: Math.max(-limit, Math.min(limit, p.y)),
    }),
    [limit]
  );

  useEffect(() => {
    setPos((p) => clamp(p));
  }, [clamp]);

  const onPointerDown = (e: React.PointerEvent) => {
    if (zoom <= 1) return;
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, ox: pos.x, oy: pos.y };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!drag.current) return;
    const d = drag.current;
    setPos(clamp({ x: d.ox + (e.clientX - d.x), y: d.oy + (e.clientY - d.y) }));
  };
  const onPointerUp = () => {
    drag.current = null;
  };

  const save = async () => {
    const img = imgRef.current;
    if (!img || !file) return;
    setBusy(true);
    setErr(null);
    try {
      const canvas = document.createElement("canvas");
      canvas.width = OUT;
      canvas.height = OUT;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Could not prepare the image");
      const k = OUT / BOX;
      const w = img.naturalWidth;
      const h = img.naturalHeight;
      // Same maths the preview uses: object-fit: cover, then scale + pan.
      const cover = Math.max(OUT / w, OUT / h);
      const dw = w * cover;
      const dh = h * cover;
      ctx.translate(OUT / 2 + pos.x * k, OUT / 2 + pos.y * k);
      ctx.scale(zoom, zoom);
      ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", 0.92));
      if (!blob) throw new Error("Could not export the image");
      const base = file.name.replace(/\.[^.]+$/, "") || "photo";
      onDone(new File([blob], `${base}.webp`, { type: "image/webp" }));
    } catch (e: any) {
      setErr(e?.message ?? "Could not prepare the image");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onCancel} title={title}>
      <div className="flex flex-col items-center gap-4">
        <div
          className="relative overflow-hidden rounded-full border border-border bg-muted/40 touch-none"
          style={{ width: BOX, height: BOX }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          {url ? (
            <img
              ref={imgRef}
              src={url}
              alt="Preview"
              draggable={false}
              className={cn("size-full select-none object-cover", zoom > 1 ? "cursor-grab active:cursor-grabbing" : "cursor-default")}
              style={{ transform: `translate(${pos.x}px, ${pos.y}px) scale(${zoom})` }}
            />
          ) : (
            <div className="flex size-full items-center justify-center"><Loader2 className="size-5 animate-spin text-muted-foreground" /></div>
          )}
        </div>

        <div className="flex w-full max-w-sm items-center gap-2">
          <Btn type="button" variant="ghost" onClick={() => setZoom((z) => Math.max(1, Math.round((z - 0.1) * 10) / 10))} title="Zoom out">
            <ZoomOut className="size-4" />
          </Btn>
          <input
            type="range"
            min={1}
            max={3}
            step={0.05}
            value={zoom}
            onChange={(e) => setZoom(Number(e.target.value))}
            className="h-1.5 flex-1 cursor-pointer appearance-none rounded-full bg-muted accent-primary"
            aria-label="Zoom"
          />
          <Btn type="button" variant="ghost" onClick={() => setZoom((z) => Math.min(3, Math.round((z + 0.1) * 10) / 10))} title="Zoom in">
            <ZoomIn className="size-4" />
          </Btn>
          <span className="w-10 text-right text-micro font-semibold tabular-nums text-muted-foreground">{zoom.toFixed(1)}×</span>
        </div>

        <div className="flex items-center gap-2">
          <Btn type="button" variant="ghost" onClick={() => { setZoom(1); setPos({ x: 0, y: 0 }); }}>
            <RotateCcw className="size-3.5" /> Reset
          </Btn>
          <span className="text-micro text-muted-foreground">
            {zoom > 1 ? "Drag the photo to reposition" : "Zoom in to crop"}
          </span>
        </div>

        {err && <p className="text-meta font-medium text-rose-400">{err}</p>}

        <div className="flex w-full justify-end gap-2">
          <Btn type="button" variant="ghost" onClick={onCancel} disabled={busy}>Cancel</Btn>
          <Btn type="button" variant="primary" onClick={save} disabled={busy || !url}>
            {busy ? <><Loader2 className="size-3.5 animate-spin" /> Saving…</> : <><Crop className="size-3.5" /> Use photo</>}
          </Btn>
        </div>
      </div>
    </Modal>
  );
}
