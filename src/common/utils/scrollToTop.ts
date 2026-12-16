const MIN_DURATION_MS = 180;
const MAX_DURATION_MS = 360;
const SETTLE_WINDOW_MS = 700;
const SETTLE_CHECK_DELAYS_MS = [60, 180, 360, 520];
const MAX_SETTLE_CORRECTIONS = 10;

const SCROLL_CANCEL_KEYS = new Set([
  "ArrowUp",
  "ArrowDown",
  "PageUp",
  "PageDown",
  "Home",
  "End",
  " ",
  "Spacebar",
]);

let activeCancel: (() => void) | null = null;

const getCurrentScrollY = (): number => {
  if (typeof window === "undefined") return 0;
  return (
    window.scrollY ||
    window.pageYOffset ||
    document.documentElement?.scrollTop ||
    document.body?.scrollTop ||
    0
  );
};

const scrollWindowInstant = (top: number): void => {
  if (typeof window === "undefined" || typeof window.scrollTo !== "function") {
    return;
  }
  window.scrollTo(0, top);
};

const prefersReducedMotion = (): boolean => {
  if (
    typeof window === "undefined" ||
    typeof window.matchMedia !== "function"
  ) {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
};

/**
 * Rola suavemente a janela até o topo (scrollY = 0) sem usar `behavior: "smooth"` nativo.
 *
 * No iOS Safari, `window.scrollTo({ top: 0, behavior: "smooth" })` costuma parar em ~36–44px
 * quando a barra de navegação do navegador se expande durante a animação, deslocando o viewport
 * e deixando o `HeaderSeason` parcialmente escondido sob a barra fixa superior.
 *
 * A animação via `requestAnimationFrame` somada à guarda pós-chegada (cancelada imediatamente
 * em qualquer interação do usuário) garante que o scroll assente exatamente em `0`.
 */
export const scrollToTopSmooth = (): (() => void) => {
  if (typeof window === "undefined") {
    return () => {};
  }

  activeCancel?.();

  const startY = getCurrentScrollY();
  if (startY <= 0) {
    scrollWindowInstant(0);
    return () => {};
  }

  let cancelled = false;
  let rafId: number | null = null;
  let settleRafId: number | null = null;
  let settleListenersAttached = false;
  const timers: number[] = [];

  const clearTimers = () => {
    while (timers.length > 0) {
      const id = timers.pop();
      if (id !== undefined) {
        window.clearTimeout(id);
      }
    }
  };

  const cleanup = () => {
    if (cancelled) return;
    cancelled = true;

    if (rafId !== null && typeof window.cancelAnimationFrame === "function") {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (
      settleRafId !== null &&
      typeof window.cancelAnimationFrame === "function"
    ) {
      window.cancelAnimationFrame(settleRafId);
      settleRafId = null;
    }

    clearTimers();

    window.removeEventListener("touchstart", cleanup, true);
    window.removeEventListener("mousedown", cleanup, true);
    window.removeEventListener("wheel", cleanup, true);
    window.removeEventListener("keydown", handleKeyDown, true);

    if (settleListenersAttached) {
      window.removeEventListener("scroll", handleSettleEvent);
      window.removeEventListener("resize", handleSettleEvent);
      window.visualViewport?.removeEventListener("resize", handleSettleEvent);
      window.visualViewport?.removeEventListener("scroll", handleSettleEvent);
      settleListenersAttached = false;
    }

    if (activeCancel === cleanup) {
      activeCancel = null;
    }
  };

  function handleKeyDown(event: KeyboardEvent) {
    if (SCROLL_CANCEL_KEYS.has(event.key)) {
      cleanup();
    }
  }

  let corrections = 0;

  const enforceTopIfDrifted = () => {
    if (cancelled || corrections >= MAX_SETTLE_CORRECTIONS) return;
    if (getCurrentScrollY() > 0) {
      corrections += 1;
      scrollWindowInstant(0);
    }
  };

  function handleSettleEvent() {
    enforceTopIfDrifted();
    if (
      !cancelled &&
      settleRafId === null &&
      typeof window.requestAnimationFrame === "function"
    ) {
      settleRafId = window.requestAnimationFrame(() => {
        settleRafId = null;
        enforceTopIfDrifted();
      });
    }
  }

  const startSettleGuard = () => {
    if (cancelled) return;

    if (!settleListenersAttached) {
      settleListenersAttached = true;
      window.addEventListener("scroll", handleSettleEvent, { passive: true });
      window.addEventListener("resize", handleSettleEvent, { passive: true });
      window.visualViewport?.addEventListener("resize", handleSettleEvent);
      window.visualViewport?.addEventListener("scroll", handleSettleEvent);
    }

    for (const delay of SETTLE_CHECK_DELAYS_MS) {
      timers.push(window.setTimeout(enforceTopIfDrifted, delay));
    }
    timers.push(window.setTimeout(cleanup, SETTLE_WINDOW_MS));
  };

  activeCancel = cleanup;

  window.addEventListener("touchstart", cleanup, {
    passive: true,
    capture: true,
  });
  window.addEventListener("mousedown", cleanup, {
    passive: true,
    capture: true,
  });
  window.addEventListener("wheel", cleanup, { passive: true, capture: true });
  window.addEventListener("keydown", handleKeyDown, {
    passive: true,
    capture: true,
  });

  if (
    prefersReducedMotion() ||
    typeof window.requestAnimationFrame !== "function"
  ) {
    scrollWindowInstant(0);
    startSettleGuard();
    return cleanup;
  }

  const duration = Math.min(
    MAX_DURATION_MS,
    Math.max(MIN_DURATION_MS, Math.round(startY * 0.35)),
  );
  let startTime: number | null = null;

  const step = (timestamp: number) => {
    if (cancelled) return;
    if (startTime === null) {
      startTime = timestamp;
    }

    const elapsed = Math.max(0, timestamp - startTime);
    const progress = Math.min(1, elapsed / duration);
    const eased = 1 - Math.pow(1 - progress, 3);
    const nextY =
      progress >= 1 ? 0 : Math.max(0, Math.round(startY * (1 - eased)));

    scrollWindowInstant(nextY);

    if (progress < 1) {
      rafId = window.requestAnimationFrame(step);
    } else {
      rafId = null;
      startSettleGuard();
    }
  };

  rafId = window.requestAnimationFrame(step);

  return cleanup;
};
