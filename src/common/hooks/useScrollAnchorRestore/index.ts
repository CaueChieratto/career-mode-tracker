import { useEffect, useRef } from "react";
import {
  ClickAnchorPayload,
  NavigationSessionStore,
} from "../../services/NavigationSessionStore";

/**
 * Hook reutilizável para restaurar o scroll suave até um elemento recém adicionado ou editado.
 * Consome a âncora salva em `NavigationSessionStore` (one-shot) e persiste em ref até
 * que o elemento seja encontrado no DOM e o scrollIntoView executado.
 */
export function useScrollAnchorRestore(
  viewKey: string,
  dependencies: unknown[] = [],
): void {
  const pendingAnchorRef = useRef<ClickAnchorPayload | null>(null);

  useEffect(() => {
    const anchor =
      pendingAnchorRef.current ||
      NavigationSessionStore.peekClickAnchor(viewKey);
    if (!anchor) return;
    pendingAnchorRef.current = anchor;

    let timer: ReturnType<typeof setTimeout> | null = null;
    let attempts = 0;
    const maxAttempts = 20;

    const tryScroll = () => {
      const currentAnchor =
        NavigationSessionStore.peekClickAnchor(viewKey) ||
        pendingAnchorRef.current;
      if (!currentAnchor) return;

      try {
        if (currentAnchor.anchorSelector) {
          const el = document.querySelector(currentAnchor.anchorSelector);
          if (el) {
            NavigationSessionStore.consumeClickAnchor(viewKey);
            pendingAnchorRef.current = null;
            el.scrollIntoView({ behavior: "smooth", block: "center" });
            return;
          }
        } else if (currentAnchor.scrollY > 0) {
          NavigationSessionStore.consumeClickAnchor(viewKey);
          pendingAnchorRef.current = null;
          window.scrollTo({ top: currentAnchor.scrollY, behavior: "smooth" });
          return;
        }
      } catch {
        // Ignora erros de sintaxe de seletores inválidos
      }

      attempts++;
      if (attempts < maxAttempts) {
        timer = setTimeout(tryScroll, 50);
      }
    };

    const rafId = requestAnimationFrame(tryScroll);

    return () => {
      cancelAnimationFrame(rafId);
      if (timer) clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewKey, ...dependencies]);
}
