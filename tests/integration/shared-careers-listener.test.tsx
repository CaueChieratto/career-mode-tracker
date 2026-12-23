// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { signOut } from "firebase/auth";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CareersProvider,
  resetCareersStoreForTests,
  useCareers,
} from "../../src/common/hooks/Career/UseCareer";
import { ServiceCareer } from "../../src/common/services/ServiceCareer";
import { ServiceCareerGroup } from "../../src/pages/GroupCareerPage/services/ServiceCareerGroup";
import { career, season } from "../../src/test/factories/domain";
import { auth } from "./firebaseClient";
import { login, put, resetData, seedCareer } from "./helpers";

const RouteConsumer = ({
  name,
  onSnapshotData,
}: {
  name: string;
  onSnapshotData?: (route: string, ids: string[], loading: boolean) => void;
}) => {
  const { careers, loading } = useCareers();
  onSnapshotData?.(
    name,
    careers.map((c) => c.id),
    loading,
  );
  return <div data-testid={`route-${name}`}>{careers.length}</div>;
};

describe("Fase 3 - Listener compartilhado no Firebase Emulator (F-01)", () => {
  beforeEach(async () => {
    resetCareersStoreForTests();
    await resetData();
  });

  afterEach(async () => {
    cleanup();
    resetCareersStoreForTests();
    vi.restoreAllMocks();
    await signOut(auth);
  });

  it("mantem 1 onSnapshot nas transicoes SPA e encerra antes de entregar dados na troca de usuario", async () => {
    // 1. Seed User A e User B no Firestore Emulator
    const uidA = await login("a");
    await seedCareer(
      career({
        id: "c1",
        clubName: "FC Barcelona",
        managerName: "Hansi Flick",
        updatedAt: 1000,
        clubData: [season({ id: "s1", seasonNumber: 1 })],
      }),
    );
    await put(`users/${uidA}/careerGroups/g1`, {
      id: "g1",
      managerName: "Hansi Flick",
      careerIds: ["c1"],
      createdAt: new Date(),
      updatedAt: 2000,
    });

    const uidB = await login("b");
    await seedCareer(
      career({
        id: "c2",
        clubName: "FC Barcelona B",
        managerName: "Rafa Márquez",
        updatedAt: 3000,
        clubData: [season({ id: "s1", seasonNumber: 1 })],
      }),
    );
    await signOut(auth);

    // 2. Instrumentar inscrições e cancelamentos reais (sem confundir com callbacks)
    let subscriptions = 0;
    let unsubscriptions = 0;
    const events: string[] = [];
    const originalGetAll = ServiceCareer.getAll.bind(ServiceCareer);

    vi.spyOn(ServiceCareer, "getAll").mockImplementation((cb, onError) => {
      subscriptions += 1;
      const subId = subscriptions;
      events.push(`subscribe:#${subId}:uid=${auth.currentUser?.uid}`);
      const unsub = originalGetAll((data) => {
        events.push(
          `callback:#${subId}:uid=${auth.currentUser?.uid}:count=${data.length}`,
        );
        cb(data);
      }, onError);
      return () => {
        unsubscriptions += 1;
        events.push(`unsubscribe:#${subId}`);
        unsub?.();
      };
    });

    // 3. Login User A + montar CareersProvider
    await login("a");
    let latestIds: string[] = [];
    let latestLoading = true;
    const record = (_route: string, ids: string[], loading: boolean) => {
      latestIds = ids;
      latestLoading = loading;
    };

    const view = render(
      <CareersProvider>
        <RouteConsumer name="CareersPage" onSnapshotData={record} />
      </CareersProvider>,
    );

    await waitFor(() => {
      expect(latestLoading).toBe(false);
      expect(latestIds).toEqual(["c1"]);
    });
    expect(subscriptions).toBe(1);
    expect(unsubscriptions).toBe(0);

    // 4. CareersPage -> Season -> ComparePlayers -> CareersPage -> GroupCareerPage
    for (const route of ["Season", "ComparePlayers", "CareersPage", "GroupCareerPage"]) {
      view.rerender(
        <CareersProvider>
          <RouteConsumer name={route} onSnapshotData={record} />
        </CareersProvider>,
      );
      expect(subscriptions).toBe(1);
      expect(unsubscriptions).toBe(0);
    }

    const groupData = await ServiceCareerGroup.getById("g1");
    expect(groupData?.careers.map((c) => c.id)).toEqual(["c1"]);

    // 5. Logout User A -> deve encerrar o listener #1
    await act(async () => {
      await signOut(auth);
    });
    await waitFor(() => {
      expect(unsubscriptions).toBe(1);
      expect(latestIds).toEqual([]);
    });

    // 6. Login User B -> deve criar listener #2 somente apos #1 encerrado e entregar apenas c2
    await act(async () => {
      await login("b");
    });
    await waitFor(() => {
      expect(subscriptions).toBe(2);
      expect(latestLoading).toBe(false);
      expect(latestIds).toEqual(["c2"]);
    });

    const unsub1Index = events.indexOf("unsubscribe:#1");
    const sub2Index = events.indexOf(`subscribe:#2:uid=${uidB}`);
    const cb2Index = events.findIndex((e) => e.startsWith("callback:#2:"));
    expect(unsub1Index).toBeGreaterThan(-1);
    expect(sub2Index).toBeGreaterThan(unsub1Index);
    expect(cb2Index).toBeGreaterThan(sub2Index);

    // 7. Desmontar provider -> deve encerrar listener #2
    view.unmount();
    expect(unsubscriptions).toBe(2);
  });
});
