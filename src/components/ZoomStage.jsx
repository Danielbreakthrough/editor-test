"use client";

// One scrolling/zooming page viewport, shared by the PDF, Sign and Watermark
// editors so all three behave identically.
//
// Why it exists: each editor used to render the page inside a plain
// `overflow-auto` flex box. At zoom > 100% the page grew wider than the box and
// the right-hand side (and all four corners) became unreachable — there was no
// canvas around the page to pan into.
//
// What it does instead:
//   * keeps generous breathing room on ALL four sides, sized from the viewport
//     itself (about half a screen), so any corner of the page can be scrolled
//     to the middle of the screen at any zoom level;
//   * lets the browser do the scrolling natively (one finger = native momentum
//     scroll, no JS pan loop, no lag) with `touch-action: pan-x pan-y`;
//   * keeps two-finger pinch zoom focal via usePinchZoom.

import { useEffect, useRef, useState } from "react";
import { usePinchZoom } from "@/hooks/usePinchZoom";

export default function ZoomStage({
  stageRef,
  contentRef,
  setScale,
  min = 0.5,
  max = 3,
  className = "",
  children,
  ...rest
}) {
  const innerStageRef = useRef(null);
  const innerContentRef = useRef(null);
  const scrollRef = stageRef || innerStageRef;
  const pageRef = contentRef || innerContentRef;
  const [pad, setPad] = useState({ x: 48, y: 48 });

  usePinchZoom(scrollRef, setScale, { min, max, contentRef: pageRef });

  // Padding is measured from the viewport, not the page, so the free space is
  // always enough to bring any edge or corner into view.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      setPad({
        x: Math.max(32, Math.round(rect.width * 0.5)),
        y: Math.max(32, Math.round(rect.height * 0.5)),
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [scrollRef]);

  // With free space on every side the page would otherwise start off-screen, so
  // keep it centred while the page is still settling (loading, first render,
  // page swap). The moment the reader moves the view themselves we stop.
  const userMovedRef = useRef(false);
  useEffect(() => {
    const el = scrollRef.current;
    const page = pageRef.current;
    if (!el || !page || typeof ResizeObserver === "undefined") return;

    const centre = () => {
      if (userMovedRef.current || !page.offsetWidth) return;
      el.scrollLeft = Math.max(0, (el.scrollWidth - el.clientWidth) / 2);
      el.scrollTop = Math.max(0, (el.scrollHeight - el.clientHeight) / 2);
    };
    const markMoved = () => {
      userMovedRef.current = true;
    };

    centre();
    const observer = new ResizeObserver(centre);
    observer.observe(page);
    observer.observe(el);
    el.addEventListener("wheel", markMoved, { passive: true });
    el.addEventListener("pointerdown", markMoved, { passive: true });
    el.addEventListener("touchstart", markMoved, { passive: true });
    el.addEventListener("keydown", markMoved);
    return () => {
      observer.disconnect();
      el.removeEventListener("wheel", markMoved);
      el.removeEventListener("pointerdown", markMoved);
      el.removeEventListener("touchstart", markMoved);
      el.removeEventListener("keydown", markMoved);
    };
  }, [scrollRef, pageRef]);

  return (
    <div
      ref={scrollRef}
      className={`relative flex-1 overflow-auto overscroll-contain ${className}`}
      style={{
        touchAction: "pan-x pan-y",
        WebkitOverflowScrolling: "touch",
        scrollBehavior: "auto",
      }}
      {...rest}
    >
      <div
        className="flex w-max min-w-full justify-center"
        style={{
          paddingLeft: pad.x,
          paddingRight: pad.x,
          paddingTop: pad.y,
          paddingBottom: pad.y,
        }}
      >
        <div ref={pageRef} className="relative h-fit w-fit">
          {children}
        </div>
      </div>
    </div>
  );
}
