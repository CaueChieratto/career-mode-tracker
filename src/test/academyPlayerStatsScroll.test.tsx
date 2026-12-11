// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getLineupPlayerItemId,
  ScrollReturnPlayer,
  useScrollToStatsCard,
} from "../pages/Academy/layouts/AcademyContent/components/Tournament/features/Match/components/ManageMatchView/hooks/useScrollToStatsCard";

type StatsCardHarnessProps = {
  selectedPlayerId: string | null;
  typingValue?: string;
  scrollReturnPlayer?: ScrollReturnPlayer | null;
  onScrollReturnHandled?: () => void;
};

const StatsCardHarness = ({
  selectedPlayerId,
  typingValue,
  scrollReturnPlayer,
  onScrollReturnHandled,
}: StatsCardHarnessProps) => {
  const statsCardRef = useScrollToStatsCard(
    selectedPlayerId,
    scrollReturnPlayer,
    onScrollReturnHandled,
  );

  return (
    <div>
      <div id={getLineupPlayerItemId("field-player")} data-testid="lineup-player-field" />
      <div id={getLineupPlayerItemId("goalkeeper")} data-testid="lineup-player-gk" />
      {selectedPlayerId ? (
        <div ref={statsCardRef} data-testid="stats-card" data-typing={typingValue} />
      ) : null}
    </div>
  );
};

const scrollTo = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    callback(0);
    return 1;
  });
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  vi.stubGlobal("scrollTo", scrollTo);
  Object.defineProperty(window, "scrollY", {
    configurable: true,
    value: 200,
  });
  scrollTo.mockReset();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const setLongLineupPosition = (container: HTMLElement) => {
  const statsCard = container.querySelector<HTMLElement>("[data-testid='stats-card']")!;
  vi.spyOn(statsCard, "getBoundingClientRect").mockReturnValue({
    top: 1400,
  } as DOMRect);
};

const runStatsScroll = () => act(() => vi.advanceTimersByTime(160));

describe("academy player stats scroll", () => {
  it("scrolls to the stats header when opening a player from a long lineup", () => {
    const view = render(<StatsCardHarness selectedPlayerId="field-player" />);
    setLongLineupPosition(view.container);

    runStatsScroll();

    expect(scrollTo).toHaveBeenCalledWith({ top: 1512, behavior: "smooth" });
  });

  it("scrolls again when changing to a goalkeeper already in the mounted card", () => {
    const view = render(<StatsCardHarness selectedPlayerId="field-player" />);
    setLongLineupPosition(view.container);
    runStatsScroll();

    view.rerender(<StatsCardHarness selectedPlayerId="goalkeeper" />);
    setLongLineupPosition(view.container);
    runStatsScroll();

    expect(scrollTo).toHaveBeenCalledTimes(2);
  });

  it("does not scroll while editing stats or after closing the card", () => {
    const view = render(
      <StatsCardHarness selectedPlayerId="goalkeeper" typingValue="0" />,
    );
    setLongLineupPosition(view.container);
    runStatsScroll();

    view.rerender(
      <StatsCardHarness selectedPlayerId="goalkeeper" typingValue="5" />,
    );
    runStatsScroll();
    view.rerender(<StatsCardHarness selectedPlayerId={null} />);
    runStatsScroll();

    expect(scrollTo).toHaveBeenCalledTimes(1);
  });

  it("cancels the scheduled scroll when the card unmounts", () => {
    const view = render(<StatsCardHarness selectedPlayerId="goalkeeper" />);
    setLongLineupPosition(view.container);
    view.unmount();

    runStatsScroll();

    expect(scrollTo).not.toHaveBeenCalled();
  });

  it("runs after the workspace scroll that happens when entering the match", () => {
    const view = render(<StatsCardHarness selectedPlayerId="field-player" />);
    setLongLineupPosition(view.container);
    window.setTimeout(() => window.scrollTo({ top: 13, behavior: "smooth" }), 150);

    runStatsScroll();

    expect(scrollTo.mock.calls).toEqual([
      [{ top: 13, behavior: "smooth" }],
      [{ top: 1512, behavior: "smooth" }],
    ]);
  });

  it("scrolls back to the selected player item after saving statistics", () => {
    const onScrollReturnHandled = vi.fn();
    const view = render(
      <StatsCardHarness
        selectedPlayerId="field-player"
        onScrollReturnHandled={onScrollReturnHandled}
      />,
    );
    setLongLineupPosition(view.container);
    runStatsScroll();
    scrollTo.mockClear();

    const playerEl = view.container.querySelector<HTMLElement>(
      `#${getLineupPlayerItemId("field-player")}`,
    )!;
    vi.spyOn(playerEl, "getBoundingClientRect").mockReturnValue({
      top: 300,
    } as DOMRect);

    view.rerender(
      <StatsCardHarness
        selectedPlayerId={null}
        scrollReturnPlayer={{ playerId: "field-player", requestId: 1 }}
        onScrollReturnHandled={onScrollReturnHandled}
      />,
    );
    runStatsScroll();

    expect(scrollTo).toHaveBeenCalledWith({ top: 412, behavior: "smooth" });
    expect(onScrollReturnHandled).toHaveBeenCalledTimes(1);
  });

  it("cancels scroll back if another player is selected before the delay elapses", () => {
    const onScrollReturnHandled = vi.fn();
    const view = render(
      <StatsCardHarness
        selectedPlayerId={null}
        scrollReturnPlayer={{ playerId: "field-player", requestId: 1 }}
        onScrollReturnHandled={onScrollReturnHandled}
      />,
    );

    const playerEl = view.container.querySelector<HTMLElement>(
      `#${getLineupPlayerItemId("field-player")}`,
    )!;
    vi.spyOn(playerEl, "getBoundingClientRect").mockReturnValue({
      top: 300,
    } as DOMRect);

    view.rerender(
      <StatsCardHarness
        selectedPlayerId="goalkeeper"
        scrollReturnPlayer={null}
        onScrollReturnHandled={onScrollReturnHandled}
      />,
    );
    setLongLineupPosition(view.container);
    runStatsScroll();

    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(scrollTo).toHaveBeenCalledWith({ top: 1512, behavior: "smooth" });
    expect(onScrollReturnHandled).not.toHaveBeenCalled();
  });
});
