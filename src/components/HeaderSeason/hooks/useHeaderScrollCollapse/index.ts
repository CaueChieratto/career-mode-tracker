import { RefObject, useEffect } from "react";

const COLLAPSE_DISTANCE = 72;

const smoothstep = (t: number): number => {
  const clamped = Math.max(0, Math.min(1, t));
  return clamped * clamped * (3 - 2 * clamped);
};

/**
 * Atualiza variáveis CSS diretamente no elemento do header via requestAnimationFrame,
 * evitando re-renders React e jitter de scroll durante o colapso progressivo.
 */
export const useHeaderScrollCollapse = (
  headerRef: RefObject<HTMLElement>,
  enabled: boolean,
): void => {
  useEffect(() => {
    const el = headerRef.current;
    if (!el || !enabled) return;

    let rafId: number | null = null;
    let lastOffset = -1;

    const applyFromScroll = () => {
      rafId = null;
      const node = headerRef.current;
      if (!node) return;

      const rawY =
        typeof window !== "undefined"
          ? window.scrollY ||
            window.pageYOffset ||
            document.documentElement?.scrollTop ||
            0
          : 0;
      const offset = Math.max(0, Math.min(COLLAPSE_DISTANCE, rawY));
      if (Math.abs(offset - lastOffset) < 0.25) return;
      lastOffset = offset;

      const p = offset / COLLAPSE_DISTANCE;
      const expandedOpacity = 1 - smoothstep(p / 0.72);
      const metaOpacity = 1 - smoothstep(p / 0.52);
      const compactOpacity = smoothstep((p - 0.35) / 0.65);

      node.style.setProperty("--scroll-offset", `${offset}px`);
      node.style.setProperty("--expanded-opacity", `${expandedOpacity}`);
      node.style.setProperty("--expanded-y", `${-10 * p}px`);
      node.style.setProperty("--meta-opacity", `${metaOpacity}`);
      node.style.setProperty("--meta-y", `${-6 * p}px`);
      node.style.setProperty("--compact-opacity", `${compactOpacity}`);
      node.style.setProperty("--compact-y", `${8 * (1 - compactOpacity)}px`);
      node.dataset.collapsed = p > 0.4 ? "true" : "false";
      node.dataset.scrolled = offset > 0 ? "true" : "false";
    };

    const handleScroll = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(applyFromScroll);
    };

    applyFromScroll();
    window.addEventListener("scroll", handleScroll, { passive: true });
    window.addEventListener("resize", handleScroll, { passive: true });
    window.visualViewport?.addEventListener("resize", handleScroll);
    window.visualViewport?.addEventListener("scroll", handleScroll);

    return () => {
      window.removeEventListener("scroll", handleScroll);
      window.removeEventListener("resize", handleScroll);
      window.visualViewport?.removeEventListener("resize", handleScroll);
      window.visualViewport?.removeEventListener("scroll", handleScroll);
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [headerRef, enabled]);
};
