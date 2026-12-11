import { useEffect, useRef } from "react";

const STATS_SCROLL_DELAY = 160;
const STATS_SCROLL_OFFSET = 88;

export type ScrollReturnPlayer = {
  playerId: string;
  requestId: number;
};

export const getLineupPlayerItemId = (playerId: string) =>
  `academy-lineup-player-${playerId}`;

const scheduleScrollToElement = (
  getElement: () => HTMLElement | null,
  onScrolled?: () => void,
): (() => void) => {
  let animationFrame: number | undefined;
  const timeout = window.setTimeout(() => {
    animationFrame = window.requestAnimationFrame(() => {
      const element = getElement();
      if (!element) return;

      const top = Math.max(
        0,
        element.getBoundingClientRect().top +
          window.scrollY -
          STATS_SCROLL_OFFSET,
      );

      window.scrollTo({ top, behavior: "smooth" });
      onScrolled?.();
    });
  }, STATS_SCROLL_DELAY);

  return () => {
    window.clearTimeout(timeout);
    if (animationFrame !== undefined) {
      window.cancelAnimationFrame(animationFrame);
    }
  };
};

export const useScrollToStatsCard = (
  selectedPlayerId: string | null,
  scrollReturnPlayer?: ScrollReturnPlayer | null,
  onScrollReturnHandled?: () => void,
) => {
  const statsCardRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!selectedPlayerId) return;

    return scheduleScrollToElement(() => statsCardRef.current);
  }, [selectedPlayerId]);

  useEffect(() => {
    if (!scrollReturnPlayer || selectedPlayerId) return;

    return scheduleScrollToElement(
      () =>
        document.getElementById(
          getLineupPlayerItemId(scrollReturnPlayer.playerId),
        ),
      onScrollReturnHandled,
    );
  }, [scrollReturnPlayer, selectedPlayerId, onScrollReturnHandled]);

  return statsCardRef;
};
