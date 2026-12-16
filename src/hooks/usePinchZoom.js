"use client";

import { useEffect, useRef } from "react";

export function usePinchZoom(ref, setScale, options = {}) {
  const min = options.min ?? 0.5;
  const max = options.max ?? 3;
  const contentRef = options.contentRef;
  const setScaleRef = useRef(setScale);
  setScaleRef.current = setScale;
  const contentRefRef = useRef(contentRef);
  contentRefRef.current = contentRef;

  useEffect(() => {
    let element = null;
    let animationFrame = 0;
    let detach = null;
    let startDistance = 0;
    let startScale = null;
    let lastMidpoint = null;
    let pinching = false;
    let pendingAnchor = null;
    let anchorTimer = 0;
    let observer = null;
    let observed = null;

    const clamp = (value) => Math.min(max, Math.max(min, +value.toFixed(3)));
    const distanceOf = (touches) => Math.hypot(
      touches[0].clientX - touches[1].clientX,
      touches[0].clientY - touches[1].clientY,
    );
    const midpointOf = (touches) => ({
      x: (touches[0].clientX + touches[1].clientX) / 2,
      y: (touches[0].clientY + touches[1].clientY) / 2,
    });
    const contentElement = () => contentRefRef.current?.current || element?.firstElementChild || null;

    const contentRect = () => {
      const content = contentElement();
      if (!content || !element) return null;
      const containerBounds = element.getBoundingClientRect();
      const contentBounds = content.getBoundingClientRect();
      return {
        left: contentBounds.left - containerBounds.left,
        top: contentBounds.top - containerBounds.top,
        width: contentBounds.width,
        height: contentBounds.height,
      };
    };

    const applyPendingAnchor = () => {
      if (!pendingAnchor || !element) return;
      const rect = contentRect();
      if (!rect?.width || !rect?.height) return;
      const desiredLeft = pendingAnchor.cx - pendingAnchor.fx * rect.width;
      const desiredTop = pendingAnchor.cy - pendingAnchor.fy * rect.height;
      element.scrollLeft += rect.left - desiredLeft;
      element.scrollTop += rect.top - desiredTop;
      clearTimeout(anchorTimer);
      anchorTimer = setTimeout(() => {
        pendingAnchor = null;
      }, 500);
    };

    const syncObserver = () => {
      const content = contentElement();
      if (!content || content === observed || !observer) return;
      if (observed) observer.unobserve(observed);
      observer.observe(content);
      observed = content;
    };

    const zoomAt = (clientX, clientY, factor, usePinchBase = false) => {
      if (!element) return;
      const containerBounds = element.getBoundingClientRect();
      const cx = clientX - containerBounds.left;
      const cy = clientY - containerBounds.top;
      const rect = contentRect();

      setScaleRef.current((current) => {
        if (usePinchBase && startScale == null) startScale = current;
        const base = usePinchBase ? startScale : current;
        const next = clamp(base * factor);
        if (next === current) return current;
        if (rect?.width && rect?.height) {
          const sameSpot = pendingAnchor && Math.abs(pendingAnchor.cx - cx) < 24 && Math.abs(pendingAnchor.cy - cy) < 24;
          pendingAnchor = {
            fx: sameSpot ? pendingAnchor.fx : (cx - rect.left) / rect.width,
            fy: sameSpot ? pendingAnchor.fy : (cy - rect.top) / rect.height,
            cx,
            cy,
          };
        }
        return next;
      });
      syncObserver();
    };

    const onTouchStart = (event) => {
      if (event.touches.length < 2) return;
      pinching = true;
      startDistance = distanceOf(event.touches);
      lastMidpoint = midpointOf(event.touches);
      startScale = null;
    };

    const onTouchMove = (event) => {
      if (!pinching || event.touches.length < 2 || !startDistance) return;
      event.preventDefault();
      event.stopPropagation();
      const midpoint = midpointOf(event.touches);
      if (lastMidpoint) {
        element.scrollLeft -= midpoint.x - lastMidpoint.x;
        element.scrollTop -= midpoint.y - lastMidpoint.y;
      }
      lastMidpoint = midpoint;
      zoomAt(midpoint.x, midpoint.y, distanceOf(event.touches) / startDistance, true);
    };

    const onTouchEnd = (event) => {
      if (event.touches.length < 2) {
        pinching = false;
        startDistance = 0;
        lastMidpoint = null;
        startScale = null;
      }
    };

    const onWheel = (event) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 100 : 1);
      zoomAt(event.clientX, event.clientY, Math.exp(-delta * 0.0015));
    };

    const listenerOptions = { passive: false, capture: true };

    function attach() {
      element = ref.current;
      if (!element) {
        animationFrame = requestAnimationFrame(attach);
        return;
      }
      if (typeof ResizeObserver !== "undefined") {
        observer = new ResizeObserver(applyPendingAnchor);
        syncObserver();
      }
      element.addEventListener("touchstart", onTouchStart, { passive: true, capture: true });
      element.addEventListener("touchmove", onTouchMove, listenerOptions);
      element.addEventListener("touchend", onTouchEnd, { passive: true, capture: true });
      element.addEventListener("touchcancel", onTouchEnd, { passive: true, capture: true });
      element.addEventListener("wheel", onWheel, listenerOptions);
      detach = () => {
        element.removeEventListener("touchstart", onTouchStart, { capture: true });
        element.removeEventListener("touchmove", onTouchMove, listenerOptions);
        element.removeEventListener("touchend", onTouchEnd, { capture: true });
        element.removeEventListener("touchcancel", onTouchEnd, { capture: true });
        element.removeEventListener("wheel", onWheel, listenerOptions);
      };
    }

    attach();
    return () => {
      cancelAnimationFrame(animationFrame);
      clearTimeout(anchorTimer);
      observer?.disconnect();
      if (detach) detach();
    };
  }, [ref, min, max]);
}

export default usePinchZoom;
