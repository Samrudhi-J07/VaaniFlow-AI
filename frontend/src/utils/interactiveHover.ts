import type { PointerEvent as ReactPointerEvent } from "react";

export type HoverTier =
  | "icon"
  | "primary"
  | "chip"
  | "card"
  | "nav"
  | "mic";

const HOVER_CLASS_MAP: Record<HoverTier, string> = {
  icon: "vf-hover vf-hover-icon",
  primary: "vf-hover vf-hover-primary",
  chip: "vf-hover vf-hover-chip",
  card: "vf-hover vf-hover-card",
  nav: "vf-hover vf-hover-nav",
  mic: "vf-hover vf-hover-mic",
};

/**
 * Returns reusable class names for VaaniFlow's metallic emerald-silver
 * floating hover system, tailored to control importance.
 */
export function vfHoverClass(tier: HoverTier = "chip"): string {
  return HOVER_CLASS_MAP[tier];
}

interface SurfacePhysics {
  el: HTMLElement;
  isHovered: boolean;
  hx: number;
  hy: number;
  tx: number;
  ty: number;
  vx: number;
  vy: number;
  energy: number;
  rx: number;
  ry: number;
  targetRx: number;
  targetRy: number;
  angle: number;
  lastMoveMs: number;
  seeded: boolean;
}

const SURFACE_SELECTOR = ".vf-hover, .vf-hover-panel";
const states = new WeakMap<HTMLElement, SurfacePhysics>();
const activeSurfaces = new Set<HTMLElement>();

let initialized = false;
let rafLoopId = 0;

function isInteractiveDisabled(el: HTMLElement): boolean {
  if ((el as HTMLButtonElement).disabled) return true;
  if (el.getAttribute("aria-disabled") === "true") return true;
  return false;
}

function canTrackFinePointer(): boolean {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia("(hover: hover) and (pointer: fine)").matches &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function applySurfaceCssVars(state: SurfacePhysics): void {
  const { style } = state.el;
  const speed = Math.hypot(state.vx, state.vy);
  const absVx = Math.min(1, Math.abs(state.vx) / 26);
  const absVy = Math.min(1, Math.abs(state.vy) / 26);

  // Stretch elliptical specular hotspot along the direction of cursor motion
  const stretchW = (1 + absVx * 0.45 + state.energy * 0.14).toFixed(3);
  const stretchH = (1 + absVy * 0.45 + (1 - absVx) * state.energy * 0.08).toFixed(3);
  const activeAlpha = state.isHovered
    ? Math.min(1, 0.85 + state.energy * 0.15).toFixed(3)
    : Math.max(0, state.energy * 0.5).toFixed(3);

  style.setProperty("--vf-hx", `${state.hx.toFixed(1)}px`);
  style.setProperty("--vf-hy", `${state.hy.toFixed(1)}px`);
  style.setProperty("--vf-tx", `${state.tx.toFixed(1)}px`);
  style.setProperty("--vf-ty", `${state.ty.toFixed(1)}px`);
  style.setProperty("--vf-px", `${state.hx.toFixed(1)}px`);
  style.setProperty("--vf-py", `${state.hy.toFixed(1)}px`);
  style.setProperty("--vf-stretch-x", stretchW);
  style.setProperty("--vf-stretch-y", stretchH);
  style.setProperty("--vf-move-energy", `${Math.min(1, state.energy + speed * 0.01).toFixed(3)}`);
  style.setProperty("--vf-chrome-angle", `${state.angle.toFixed(1)}deg`);
  style.setProperty("--vf-reflect-opacity", activeAlpha);

  if (state.el.classList.contains("vf-tilt-card")) {
    style.setProperty("--vf-rx", `${state.rx.toFixed(2)}deg`);
    style.setProperty("--vf-ry", `${state.ry.toFixed(2)}deg`);
  }
}

function stepPhysics(): void {
  rafLoopId = 0;
  const now = performance.now();
  const toRemove: HTMLElement[] = [];

  for (const el of activeSurfaces) {
    const st = states.get(el);
    if (!st || !el.isConnected) {
      toRemove.push(el);
      continue;
    }

    // Spring-like easing for trailing liquid reflection + 3D card tilt
    st.tx += (st.hx - st.tx) * 0.16;
    st.ty += (st.hy - st.ty) * 0.16;
    st.rx += (st.targetRx - st.rx) * 0.22;
    st.ry += (st.targetRy - st.ry) * 0.22;

    const timeSinceMove = now - st.lastMoveMs;
    if (timeSinceMove > 36) {
      st.vx *= 0.82;
      st.vy *= 0.82;
      st.energy *= st.isHovered ? 0.88 : 0.78;
    } else {
      st.energy *= 0.94;
    }

    applySurfaceCssVars(st);

    const trailDist = Math.hypot(st.hx - st.tx, st.hy - st.ty);
    const tiltDist = Math.abs(st.targetRx - st.rx) + Math.abs(st.targetRy - st.ry);
    const speed = Math.hypot(st.vx, st.vy);

    if (
      !st.isHovered &&
      trailDist < 0.35 &&
      tiltDist < 0.05 &&
      st.energy < 0.015 &&
      speed < 0.1
    ) {
      el.style.removeProperty("--vf-reflect-opacity");
      el.style.removeProperty("--vf-move-energy");
      el.style.removeProperty("--vf-rx");
      el.style.removeProperty("--vf-ry");
      el.removeAttribute("data-vf-active");
      toRemove.push(el);
    }
  }

  for (const el of toRemove) {
    activeSurfaces.delete(el);
  }

  if (activeSurfaces.size > 0) {
    rafLoopId = window.requestAnimationFrame(stepPhysics);
  }
}

function schedulePhysicsTick(): void {
  if (!rafLoopId && typeof window !== "undefined") {
    rafLoopId = window.requestAnimationFrame(stepPhysics);
  }
}

export function updateSurfaceFromPointer(
  el: HTMLElement,
  clientX: number,
  clientY: number
): void {
  if (!canTrackFinePointer() || isInteractiveDisabled(el)) return;
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;

  const x = clientX - rect.left;
  const y = clientY - rect.top;
  const now = performance.now();

  let st = states.get(el);
  if (!st) {
    st = {
      el,
      isHovered: true,
      hx: x,
      hy: y,
      tx: x,
      ty: y,
      vx: 0,
      vy: 0,
      energy: 0.25,
      rx: 0,
      ry: 0,
      targetRx: 0,
      targetRy: 0,
      angle: 128,
      lastMoveMs: now,
      seeded: true,
    };
    states.set(el, st);
  } else if (!st.seeded) {
    st.hx = x;
    st.hy = y;
    st.tx = x;
    st.ty = y;
    st.seeded = true;
  } else {
    const dx = x - st.hx;
    const dy = y - st.hy;
    st.vx = dx;
    st.vy = dy;
    const dist = Math.hypot(dx, dy);
    if (dist > 0.2) {
      st.energy = Math.min(1, st.energy * 0.55 + Math.min(1, dist / 22) * 0.65);
      st.angle = Math.atan2(dy, dx) * (180 / Math.PI) + 125;
    }
    st.hx = x;
    st.hy = y;
  }

  st.isHovered = true;
  st.lastMoveMs = now;

  if (el.classList.contains("vf-tilt-card")) {
    const normX = Math.max(-1, Math.min(1, (x / rect.width - 0.5) * 2));
    const normY = Math.max(-1, Math.min(1, (y / rect.height - 0.5) * 2));
    const maxTilt = el.classList.contains("vf-hover-panel") ? 1.4 : 3.4;
    st.targetRx = -normY * maxTilt;
    st.targetRy = normX * maxTilt;
  } else {
    st.targetRx = 0;
    st.targetRy = 0;
  }

  el.setAttribute("data-vf-active", "true");
  activeSurfaces.add(el);
  applySurfaceCssVars(st);
  schedulePhysicsTick();
}

export function releaseSurfacePointer(el: HTMLElement): void {
  const st = states.get(el);
  if (!st) return;
  st.isHovered = false;
  st.targetRx = 0;
  st.targetRy = 0;
  el.style.setProperty("--vf-reflect-opacity", "0");
  el.removeAttribute("data-vf-active");
  activeSurfaces.add(el);
  schedulePhysicsTick();
}

/**
 * Reusable React pointer-event handlers for individual components
 * wanting explicit React pointer event wiring without re-renders.
 */
export function createLiquidPointerHandlers<T extends HTMLElement = HTMLElement>() {
  return {
    onPointerMove: (e: ReactPointerEvent<T>) => {
      if (e.pointerType === "touch") return;
      updateSurfaceFromPointer(e.currentTarget, e.clientX, e.clientY);
    },
    onPointerLeave: (e: ReactPointerEvent<T>) => {
      releaseSurfacePointer(e.currentTarget);
    },
  };
}

/**
 * Collects the nested interactive control (if any) AND enclosing glass panel(s)
 * under the cursor so panels and their child cards reflect light simultaneously.
 */
function collectMatchingSurfaces(origin: HTMLElement | null): HTMLElement[] {
  const matched: HTMLElement[] = [];
  let cursor = origin;
  while (cursor && cursor !== document.body) {
    if (cursor.matches && cursor.matches(SURFACE_SELECTOR)) {
      if (!isInteractiveDisabled(cursor)) {
        matched.push(cursor);
      }
    }
    cursor = cursor.parentElement;
  }
  return matched;
}

/**
 * Initializes global delegated fine-pointer liquid reflection tracking
 * so every `.vf-hover` control and `.vf-hover-panel` surface tracks the cursor
 * smoothly in `requestAnimationFrame` with zero React re-renders.
 */
export function initInteractiveHoverTracking(): () => void {
  if (initialized || typeof window === "undefined" || typeof document === "undefined") {
    return () => {};
  }

  if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
    return () => {};
  }

  initialized = true;
  let lastHoveredList: HTMLElement[] = [];

  const handlePointerMove = (event: PointerEvent) => {
    if (event.pointerType === "touch" || !canTrackFinePointer()) {
      for (const el of lastHoveredList) releaseSurfacePointer(el);
      lastHoveredList = [];
      return;
    }

    const origin = event.target as HTMLElement | null;
    const nextList = collectMatchingSurfaces(origin);

    for (const prevEl of lastHoveredList) {
      if (!nextList.includes(prevEl)) {
        releaseSurfacePointer(prevEl);
      }
    }

    for (const el of nextList) {
      updateSurfaceFromPointer(el, event.clientX, event.clientY);
    }

    lastHoveredList = nextList;
  };

  const handlePointerLeaveWindow = () => {
    for (const el of lastHoveredList) {
      releaseSurfacePointer(el);
    }
    lastHoveredList = [];
  };

  document.addEventListener("pointermove", handlePointerMove, { passive: true });
  document.addEventListener("pointerleave", handlePointerLeaveWindow, { passive: true });
  window.addEventListener("blur", handlePointerLeaveWindow);

  return () => {
    initialized = false;
    handlePointerLeaveWindow();
    if (rafLoopId) {
      window.cancelAnimationFrame(rafLoopId);
      rafLoopId = 0;
    }
    document.removeEventListener("pointermove", handlePointerMove);
    document.removeEventListener("pointerleave", handlePointerLeaveWindow);
    window.removeEventListener("blur", handlePointerLeaveWindow);
  };
}
