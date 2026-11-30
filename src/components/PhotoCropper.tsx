"use client";

// Crop a profile photo to the face (Dylan, 30 Nov 2026: "I'm seeing a lot
// of unnecessary detail; the most important thing is the child's face").
// A square frame with a circle guide: drag to move the photo, pinch / mouse
// wheel / slider to zoom. Saves a 600x600 JPEG, so the small round photos
// across the app show the face, not the whole room.
//
// Done entirely in the browser; nothing is uploaded until the form saves
// the result, exactly as before.
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui";

const OUTPUT_SIZE = 600;
const MAX_ZOOM = 5;

type View = { zoom: number; x: number; y: number }; // x/y: image top-left inside the frame, px

export function PhotoCropper({
  src,
  onCancel,
  onDone,
}: {
  /** blob: or data: URL of the photo to crop. */
  src: string;
  onCancel: () => void;
  onDone: (dataUrl: string) => void;
}) {
  const frameRef = useRef<HTMLDivElement>(null);
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [frame, setFrame] = useState(300);
  const [view, setView] = useState<View>({ zoom: 1, x: 0, y: 0 });
  const [error, setError] = useState<string | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ dist: number; zoom: number } | null>(null);

  useEffect(() => {
    const image = new Image();
    image.onload = () => {
      // Start centred, the photo just covering the frame.
      const size = frameRef.current?.clientWidth ?? 300;
      const b = size / Math.min(image.naturalWidth, image.naturalHeight);
      setView({ zoom: 1, x: (size - image.naturalWidth * b) / 2, y: (size - image.naturalHeight * b) / 2 });
      setImg(image);
    };
    image.onerror = () => setError("That photo couldn't be opened. Please try another one.");
    image.src = src;
  }, [src]);

  useEffect(() => {
    const el = frameRef.current;
    if (!el) return;
    const measure = () => setFrame(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Scale that makes the photo just cover the frame at zoom 1.
  const base = img ? frame / Math.min(img.naturalWidth, img.naturalHeight) : 1;

  function clamp(v: View): View {
    if (!img) return v;
    const zoom = Math.min(MAX_ZOOM, Math.max(1, v.zoom));
    const w = img.naturalWidth * base * zoom;
    const h = img.naturalHeight * base * zoom;
    return {
      zoom,
      x: Math.min(0, Math.max(frame - w, v.x)),
      y: Math.min(0, Math.max(frame - h, v.y)),
    };
  }

  /** Zoom keeping the point (px, py) in the frame still. */
  function zoomAt(nextZoom: number, px: number, py: number) {
    setView((v) => {
      const z = Math.min(MAX_ZOOM, Math.max(1, nextZoom));
      const k = z / v.zoom;
      return clamp({ zoom: z, x: px - (px - v.x) * k, y: py - (py - v.y) * k });
    });
  }

  function local(e: React.PointerEvent | React.WheelEvent) {
    const r = frameRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  function onPointerDown(e: React.PointerEvent) {
    (e.target as Element).setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, local(e));
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      pinch.current = { dist: Math.hypot(a.x - b.x, a.y - b.y), zoom: view.zoom };
    }
  }

  function onPointerMove(e: React.PointerEvent) {
    const prev = pointers.current.get(e.pointerId);
    if (!prev) return;
    const p = local(e);
    pointers.current.set(e.pointerId, p);
    if (pointers.current.size === 2 && pinch.current) {
      const [a, b] = [...pointers.current.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      zoomAt((pinch.current.zoom * dist) / pinch.current.dist, (a.x + b.x) / 2, (a.y + b.y) / 2);
    } else if (pointers.current.size === 1) {
      setView((v) => clamp({ ...v, x: v.x + p.x - prev.x, y: v.y + p.y - prev.y }));
    }
  }

  function onPointerUp(e: React.PointerEvent) {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
  }

  function save() {
    if (!img) return;
    const scale = base * view.zoom;
    const canvas = document.createElement("canvas");
    canvas.width = OUTPUT_SIZE;
    canvas.height = OUTPUT_SIZE;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      setError("This browser couldn't crop the photo.");
      return;
    }
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, OUTPUT_SIZE, OUTPUT_SIZE);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, -view.x / scale, -view.y / scale, frame / scale, frame / scale, 0, 0, OUTPUT_SIZE, OUTPUT_SIZE);
    onDone(canvas.toDataURL("image/jpeg", 0.85));
  }

  const scale = base * view.zoom;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Crop photo"
    >
      <div className="flex w-full max-w-sm flex-col gap-4 rounded-xl bg-surface p-4 shadow-xl">
        <div>
          <h2 className="font-display text-base font-semibold text-foreground">Crop the photo</h2>
          <p className="text-sm text-muted-foreground">Drag to move. Pinch or use the slider to zoom in on the face.</p>
        </div>
        <div
          ref={frameRef}
          className="relative aspect-square w-full touch-none select-none overflow-hidden rounded-lg bg-black"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onWheel={(e) => {
            const p = local(e);
            zoomAt(view.zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1), p.x, p.y);
          }}
        >
          {img && (
            // eslint-disable-next-line @next/next/no-img-element -- local blob:/data: URL being cropped
            <img
              src={src}
              alt=""
              draggable={false}
              className="pointer-events-none absolute left-0 top-0 max-w-none origin-top-left"
              style={{
                width: img.naturalWidth,
                height: img.naturalHeight,
                transform: `translate(${view.x}px, ${view.y}px) scale(${scale})`,
              }}
            />
          )}
          {/* Circle guide: what the round photo will show. */}
          <div className="pointer-events-none absolute inset-0 rounded-full shadow-[0_0_0_9999px_rgba(0,0,0,0.45)] ring-2 ring-white/80" />
        </div>
        <label className="flex items-center gap-3 text-sm text-muted-foreground">
          Zoom
          <input
            type="range"
            min={1}
            max={MAX_ZOOM}
            step={0.01}
            value={view.zoom}
            onChange={(e) => zoomAt(Number(e.target.value), frame / 2, frame / 2)}
            className="flex-1"
            aria-label="Zoom"
          />
        </label>
        {error && <p className="text-sm text-danger">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="button" onClick={save} disabled={!img}>
            Use photo
          </Button>
        </div>
      </div>
    </div>
  );
}
