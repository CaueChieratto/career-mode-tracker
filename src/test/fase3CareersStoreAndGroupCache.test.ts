// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { User } from "firebase/auth";
import { onAuthStateChanged } from "firebase/auth";
import {
  useCareers,
  notifyCareersUpdated,
  resetCareersStoreForTests,
} from "../common/hooks/Career/UseCareer";
import { ServiceCareer } from "../common/services/ServiceCareer";
import { career } from "./factories/domain";

vi.mock("../common/services/ServiceCareer", () => ({
  ServiceCareer: { getAll: vi.fn() },
}));

vi.mock("../common/helpers/Getters", () => ({
  clearGettersCache: vi.fn(),
}));

import { clearGettersCache } from "../common/helpers/Getters";

type AuthCallback = (user: User | null) => void;
let capturedAuthCallback: AuthCallback | null = null;

describe("Fase 3 - CareersStore compartilhado (F-01)", () => {
  beforeEach(() => {
    resetCareersStoreForTests();
    capturedAuthCallback = null;
    vi.mocked(onAuthStateChanged).mockImplementation((_auth, cb) => {
      capturedAuthCallback = cb as AuthCallback;
      return vi.fn();
    });
  });

  afterEach(() => {
    cleanup();
    resetCareersStoreForTests();
    vi.clearAllMocks();
  });

  it("compartilha um unico onSnapshot entre multiplos consumidores simultaneos e so cancela quando o ultimo desmonta", () => {
    const unsub = vi.fn();
    let emitData: ((careers: ReturnType<typeof career>[]) => void) | undefined;

    vi.mocked(ServiceCareer.getAll).mockImplementation((cb) => {
      emitData = cb as typeof emitData;
      return unsub;
    });

    const h1 = renderHook(() => useCareers());
    const h2 = renderHook(() => useCareers());
    const h3 = renderHook(() => useCareers());

    act(() => {
      capturedAuthCallback?.({ uid: "user-a" } as unknown as User);
    });

    expect(ServiceCareer.getAll).toHaveBeenCalledTimes(1);

    const fcb = career({ id: "fcb", clubName: "FC Barcelona" });
    act(() => {
      emitData?.([fcb]);
    });

    expect(h1.result.current.careers).toHaveLength(1);
    expect(h2.result.current.careers[0].clubName).toBe("FC Barcelona");
    expect(h3.result.current.loading).toBe(false);

    h1.unmount();
    h2.unmount();
    expect(unsub).not.toHaveBeenCalled();

    h3.unmount();
    expect(unsub).toHaveBeenCalledTimes(1);
  });

  it("propaga notifyCareersUpdated para todos os consumidores ativos", () => {
    vi.mocked(ServiceCareer.getAll).mockImplementation((cb) => {
      cb([career({ id: "fcb", clubName: "FC Barcelona" })]);
      return vi.fn();
    });

    const h1 = renderHook(() => useCareers());
    const h2 = renderHook(() => useCareers());

    act(() => {
      capturedAuthCallback?.({ uid: "user-a" } as unknown as User);
    });

    act(() => {
      notifyCareersUpdated((prev) =>
        prev.map((c) => ({ ...c, managerName: "Hansi Flick" })),
      );
    });

    expect(h1.result.current.careers[0].managerName).toBe("Hansi Flick");
    expect(h2.result.current.careers[0].managerName).toBe("Hansi Flick");
  });

  it("isola usuarios e limpa cache no logout e na troca de conta", () => {
    const unsubA = vi.fn();
    const unsubB = vi.fn();
    vi.mocked(ServiceCareer.getAll)
      .mockReturnValueOnce(unsubA)
      .mockReturnValueOnce(unsubB);

    const h = renderHook(() => useCareers());

    act(() => {
      capturedAuthCallback?.({ uid: "user-a" } as unknown as User);
    });
    expect(ServiceCareer.getAll).toHaveBeenCalledTimes(1);

    // Troca de conta: user-a -> user-b
    act(() => {
      capturedAuthCallback?.({ uid: "user-b" } as unknown as User);
    });
    expect(unsubA).toHaveBeenCalledTimes(1);
    expect(clearGettersCache).toHaveBeenCalled();
    expect(ServiceCareer.getAll).toHaveBeenCalledTimes(2);

    // Logout
    act(() => {
      capturedAuthCallback?.(null);
    });
    expect(unsubB).toHaveBeenCalledTimes(1);
    expect(h.result.current.careers).toEqual([]);
    expect(h.result.current.loading).toBe(false);
  });

  it("encerra loading e expoe erro quando o listener falha", () => {
    let emitError: ((err: Error) => void) | undefined;
    vi.mocked(ServiceCareer.getAll).mockImplementation((_cb, onError) => {
      emitError = onError;
      return vi.fn();
    });

    const h = renderHook(() => useCareers());

    act(() => {
      capturedAuthCallback?.({ uid: "user-a" } as unknown as User);
    });
    expect(h.result.current.loading).toBe(true);

    act(() => {
      emitError?.(new Error("permission-denied"));
    });

    expect(h.result.current.loading).toBe(false);
    expect(h.result.current.error?.message).toBe("permission-denied");
  });
});
