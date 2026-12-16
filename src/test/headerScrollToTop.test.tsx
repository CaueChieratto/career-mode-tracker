// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, renderHook, act } from "@testing-library/react";
import { useRef } from "react";
import { scrollToTopSmooth } from "../common/utils/scrollToTop";
import { useTabView } from "../common/hooks/UseTabView";
import { useHeaderScrollCollapse } from "../components/HeaderSeason/hooks/useHeaderScrollCollapse";

const createMockVisualViewport = () => {
  const listeners = new Map<string, Set<EventListener>>();
  return {
    addEventListener: vi.fn((type: string, cb: EventListener) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(cb);
    }),
    removeEventListener: vi.fn((type: string, cb: EventListener) => {
      listeners.get(type)?.delete(cb);
    }),
    dispatch: (type: string) => {
      listeners.get(type)?.forEach((cb) => cb(new Event(type)));
    },
  };
};

describe("scrollToTopSmooth, useTabView e useHeaderScrollCollapse (iOS Safari toolbar offset)", () => {
  let currentScrollY = 0;
  let scrollToSpy: ReturnType<typeof vi.fn>;
  let rafCallbacks: Array<{ id: number; cb: FrameRequestCallback }> = [];
  let nextRafId = 1;
  let mockViewport: ReturnType<typeof createMockVisualViewport>;
  let originalVisualViewport: VisualViewport | null;

  const setScrollY = (y: number) => {
    currentScrollY = y;
    Object.defineProperty(window, "scrollY", {
      configurable: true,
      writable: true,
      value: y,
    });
    Object.defineProperty(window, "pageYOffset", {
      configurable: true,
      writable: true,
      value: y,
    });
    Object.defineProperty(document.documentElement, "scrollTop", {
      configurable: true,
      writable: true,
      value: y,
    });
  };

  const flushRaf = (timestamp: number) => {
    const queue = rafCallbacks.slice();
    rafCallbacks = [];
    for (const item of queue) {
      item.cb(timestamp);
    }
  };

  beforeEach(() => {
    vi.useFakeTimers();
    sessionStorage.clear();
    rafCallbacks = [];
    nextRafId = 1;
    setScrollY(0);

    scrollToSpy = vi.fn((xOrOptions?: number | ScrollToOptions, y?: number) => {
      if (typeof xOrOptions === "number" && typeof y === "number") {
        setScrollY(y);
      } else if (xOrOptions && typeof xOrOptions === "object") {
        setScrollY(xOrOptions.top ?? 0);
      }
    });
    window.scrollTo = scrollToSpy as unknown as typeof window.scrollTo;

    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      const id = nextRafId++;
      rafCallbacks.push({ id, cb });
      return id;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => {
      rafCallbacks = rafCallbacks.filter((item) => item.id !== id);
    });

    originalVisualViewport = window.visualViewport;
    mockViewport = createMockVisualViewport();
    Object.defineProperty(window, "visualViewport", {
      configurable: true,
      value: mockViewport,
    });
  });

  afterEach(() => {
    Object.defineProperty(window, "visualViewport", {
      configurable: true,
      value: originalVisualViewport,
    });
    vi.restoreAllMocks();
    vi.useRealTimers();
    sessionStorage.clear();
  });

  it("anima suavemente até 0 sem usar behavior:'smooth' nativo e corrige deslocamento de ~38px da barra do Safari", () => {
    setScrollY(640);
    const cancel = scrollToTopSmooth();

    flushRaf(0);
    expect(currentScrollY).toBe(640);

    flushRaf(150);
    expect(currentScrollY).toBeGreaterThan(0);
    expect(currentScrollY).toBeLessThan(640);

    // Chega ao final da animação
    flushRaf(400);
    expect(currentScrollY).toBe(0);

    // Simula a barra de navegação do iOS Safari expandindo após a chegada e empurrando scrollY para 38px
    setScrollY(38);
    mockViewport.dispatch("resize");
    expect(currentScrollY).toBe(0);

    // Simula deslocamento silencioso capturado pela checagem temporizada
    setScrollY(36);
    vi.advanceTimersByTime(60);
    expect(currentScrollY).toBe(0);

    // Nunca deve ter usado behavior: "smooth" nativo (que trava no iOS Safari)
    for (const call of scrollToSpy.mock.calls) {
      expect(typeof call[0]).toBe("number");
    }

    cancel();
  });

  it("cancela imediatamente a guarda de topo se o usuário interagir manualmente (touchstart)", () => {
    setScrollY(500);
    scrollToTopSmooth();

    flushRaf(0);
    flushRaf(400);
    expect(currentScrollY).toBe(0);

    // Usuário toca a tela e rola manualmente para baixo
    window.dispatchEvent(new Event("touchstart"));
    setScrollY(180);
    window.dispatchEvent(new Event("scroll"));
    vi.advanceTimersByTime(200);

    expect(currentScrollY).toBe(180);
  });

  it("useTabView.handleTabClick rola até o topo real (0) na carreira do FC Barcelona mesmo com resize do visualViewport", () => {
    setScrollY(720);
    const { result, unmount } = renderHook(() =>
      useTabView("season-tab-fc-barcelona-s1", 1),
    );

    act(() => {
      result.current.handleTabClick(1);
    });

    flushRaf(0);
    flushRaf(400);
    expect(currentScrollY).toBe(0);

    setScrollY(38);
    mockViewport.dispatch("resize");
    expect(currentScrollY).toBe(0);

    unmount();
  });

  it("useHeaderScrollCollapse restaura o estado expandido (scrollY=0) quando o visualViewport dispara resize", () => {
    const HeaderProbe = () => {
      const ref = useRef<HTMLElement>(null);
      useHeaderScrollCollapse(ref, true);
      return (
        <header ref={ref} data-testid="barca-header">
          FC Barcelona
        </header>
      );
    };

    setScrollY(38);
    const { getByTestId } = render(<HeaderProbe />);
    const header = getByTestId("barca-header");

    expect(header.dataset.scrolled).toBe("true");
    expect(header.dataset.collapsed).toBe("true");

    // Após correção do scroll para 0 + resize do visualViewport
    setScrollY(0);
    act(() => {
      mockViewport.dispatch("resize");
      flushRaf(16);
    });

    expect(header.dataset.scrolled).toBe("false");
    expect(header.dataset.collapsed).toBe("false");
    expect(header.style.getPropertyValue("--meta-opacity")).toBe("1");
    expect(header.style.getPropertyValue("--compact-opacity")).toBe("0");
  });
});
