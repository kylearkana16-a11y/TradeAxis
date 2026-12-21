"use client";

import { useEffect, useRef } from "react";

const IDLE_MS = 800;
/** Distance from a panel's edge at which the pointer reveals its scrollbar. */
const EDGE = 20;
const MIN_THUMB = 28;
const INSET = 2;
const OPTED_OUT = "[data-scrollbar=none]";

type Axis = "y" | "x";
const AXES: Axis[] = ["y", "x"];

const isPage = (el: Element) => el === document.scrollingElement;

function canScroll(el: Element, axis: Axis) {
  const overflows = axis === "y" ? el.scrollHeight > el.clientHeight + 1 : el.scrollWidth > el.clientWidth + 1;
  if (!overflows) return false;
  if (isPage(el)) return axis === "y";
  const style = getComputedStyle(el);
  return /auto|scroll/.test(axis === "y" ? style.overflowY : style.overflowX);
}

/** Closest scrollable panel around an element, or the page itself. */
function nearestScroller(from: EventTarget | null): Element | null {
  for (let el = from instanceof Element ? from : null; el && el !== document.body; el = el.parentElement) {
    if (!isPage(el) && !el.matches(OPTED_OUT) && AXES.some((axis) => canScroll(el, axis))) return el;
  }
  return document.scrollingElement;
}

/** Visible part of a scroller, in viewport coordinates. */
function visibleBox(el: Element) {
  const view = { top: 0, left: 0, right: document.documentElement.clientWidth, bottom: window.innerHeight };
  if (isPage(el)) return view;
  const r = el.getBoundingClientRect();
  return {
    top: Math.max(view.top, r.top),
    left: Math.max(view.left, r.left),
    right: Math.min(view.right, r.right),
    bottom: Math.min(view.bottom, r.bottom),
  };
}

/**
 * One pair of overlay thumbs shared by every scrollable area. Native scrolling is untouched; v16.css only hides the native bars.
 * The thumbs float above the active scroller, so showing them never moves the layout, and new panels need no wiring.
 */
export function AutoScrollbars() {
  const yRef = useRef<HTMLDivElement>(null);
  const xRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!yRef.current || !xRef.current) return;
    const thumbs = { y: yRef.current, x: xRef.current };
    let active: Element | null = null;
    let hovered: Element | null = null;
    let drag: { axis: Axis; pointer: number; scroll: number; ratio: number } | null = null;
    let overThumb = false;
    let timer = 0;
    let frame = 0;

    const hide = () => {
      if (drag || overThumb) return;
      for (const axis of AXES) thumbs[axis].dataset.visible = "false";
    };
    const scheduleHide = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(hide, IDLE_MS);
    };

    /** Draws one thumb and returns the scroll distance per pixel of thumb travel. */
    const place = (el: Element, axis: Axis) => {
      const thumb = thumbs[axis];
      const box = visibleBox(el);
      const vertical = axis === "y";
      const track = (vertical ? box.bottom - box.top : box.right - box.left) - INSET * 2;
      if (!canScroll(el, axis) || track < MIN_THUMB * 1.5) {
        thumb.dataset.visible = "false";
        return 0;
      }
      const [size, total, offset] = vertical
        ? [el.clientHeight, el.scrollHeight, el.scrollTop]
        : [el.clientWidth, el.scrollWidth, el.scrollLeft];
      const length = Math.max(MIN_THUMB, (track * size) / total);
      const travel = track - length;
      const at = INSET + travel * Math.min(1, Math.max(0, offset / (total - size)));
      const thickness = el.closest("#sidebar") ? 4 : 6;
      const x = vertical ? box.right - thickness - INSET : box.left + at;
      const y = vertical ? box.top + at : box.bottom - thickness - INSET;
      thumb.style.width = `${vertical ? thickness : length}px`;
      thumb.style.height = `${vertical ? length : thickness}px`;
      thumb.style.transform = `translate3d(${x}px, ${y}px, 0)`;
      thumb.dataset.inDialog = String(Boolean(el.closest("[role=dialog], [role=alertdialog]")));
      thumb.dataset.visible = "true";
      return (total - size) / travel;
    };

    const show = (el: Element | null) => {
      if (!el || (drag && el !== active)) return;
      active = el;
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        if (!el.isConnected) return hide();
        for (const axis of AXES) place(el, axis);
        scheduleHide();
      });
    };

    const onScroll = (e: Event) => {
      const el = e.target instanceof Element ? e.target : document.scrollingElement;
      if (el && !el.matches(OPTED_OUT)) show(el);
    };
    const onPointerMove = (e: PointerEvent) => {
      if (drag || overThumb || e.pointerType === "touch") return;
      const el = nearestScroller(e.target);
      if (!el) return;
      const entered = el !== hovered && !isPage(el);
      hovered = el;
      const box = visibleBox(el);
      if (entered || box.right - e.clientX < EDGE || (canScroll(el, "x") && box.bottom - e.clientY < EDGE)) show(el);
    };
    /** Keyboard users see the bar of the panel they move into. */
    const onFocusIn = (e: FocusEvent) => {
      if (!(e.target instanceof Element) || !e.target.matches(":focus-visible")) return;
      const el = nearestScroller(e.target);
      if (el && !isPage(el)) show(el);
    };
    const onResize = () => {
      overThumb = false;
      hide();
    };

    const abort = new AbortController();
    const { signal } = abort;
    document.addEventListener("scroll", onScroll, { capture: true, passive: true, signal });
    document.addEventListener("pointermove", onPointerMove, { passive: true, signal });
    document.addEventListener("focusin", onFocusIn, { signal });
    window.addEventListener("resize", onResize, { signal });

    for (const axis of AXES) {
      const thumb = thumbs[axis];
      const pointer = (e: PointerEvent) => (axis === "y" ? e.clientY : e.clientX);
      const listen = <K extends keyof HTMLElementEventMap>(type: K, handler: (e: HTMLElementEventMap[K]) => void) =>
        thumb.addEventListener(type, handler, { signal });
      const end = () => {
        drag = null;
        delete thumb.dataset.dragging;
        scheduleHide();
      };
      listen("pointerenter", () => {
        overThumb = true;
      });
      listen("pointerleave", () => {
        overThumb = false;
        scheduleHide();
      });
      // These events stop here, before an open dialog or menu reads them as a click outside and closes.
      listen("pointerdown", (e) => {
        e.stopPropagation();
        if (e.button !== 0 || !active) return;
        const ratio = place(active, axis);
        drag = { axis, pointer: pointer(e), scroll: axis === "y" ? active.scrollTop : active.scrollLeft, ratio };
        thumb.dataset.dragging = "true";
        thumb.setPointerCapture(e.pointerId);
      });
      for (const type of ["mousedown", "click"] as const) {
        listen(type, (e) => {
          e.stopPropagation();
          e.preventDefault();
        });
      }
      listen("pointermove", (e) => {
        if (drag?.axis !== axis || !active) return;
        const to = drag.scroll + (pointer(e) - drag.pointer) * drag.ratio;
        active.scrollTo({ [axis === "y" ? "top" : "left"]: to, behavior: "instant" });
      });
      listen("lostpointercapture", end);
    }

    return () => {
      abort.abort();
      window.clearTimeout(timer);
      window.cancelAnimationFrame(frame);
    };
  }, []);

  // Hidden from assistive technology: every area keeps its native keyboard, touch and screen reader scrolling.
  return (
    <>
      <div ref={yRef} className="auto-scrollbar" data-axis="y" data-visible="false" aria-hidden="true" />
      <div ref={xRef} className="auto-scrollbar" data-axis="x" data-visible="false" aria-hidden="true" />
    </>
  );
}
