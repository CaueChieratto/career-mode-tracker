import { beforeAll, beforeEach, afterAll, afterEach, vi } from "vitest";
import { terminate, waitForPendingWrites } from "firebase/firestore";
import { db } from "./firebaseClient";
import { boundary } from "./firestoreBoundary";
import { login, resetData } from "./helpers";
import { resetQuotaExceeded } from "../../src/common/utils/firestoreRetry";
import { clearSessionCaches } from "../../src/common/services/Auth/sessionCleanup";
import {
  setVercelApiTestTransport,
  type VercelApiFetchTransport,
} from "../../src/common/services/VercelApiClient";
import { POST as postSharedClubCatalog } from "../../api/shared-club-catalog";
import { POST as postFootballDataCatalog } from "../../api/football-data-catalog";
import { POST as postDeleteCareer } from "../../api/delete-career";
import { POST as postUploadBadgeImage } from "../../api/upload-badge-image";
import { POST as postConfirmBadgePersistence } from "../../api/confirm-badge-persistence";
import { POST as postCleanupFailedBadgeUpload } from "../../api/cleanup-failed-badge-upload";
import { POST as postReconcilePendingBadges } from "../../api/reconcile-pending-badges";
import { POST as postReactivateExhaustedBadges } from "../../api/reactivate-exhausted-badges";

export const defaultIntegrationVercelApiTransport: VercelApiFetchTransport = async (
  input,
  init,
) => {
  const pathname = input.startsWith("http")
    ? new URL(input).pathname
    : input.split("?")[0];
  const req = new Request(`http://127.0.0.1${pathname}`, init);

  if (pathname === "/api/shared-club-catalog") return postSharedClubCatalog(req);
  if (pathname === "/api/football-data-catalog") return postFootballDataCatalog(req);
  if (pathname === "/api/delete-career") return postDeleteCareer(req);
  if (pathname === "/api/upload-badge-image") return postUploadBadgeImage(req);
  if (pathname === "/api/confirm-badge-persistence") {
    return postConfirmBadgePersistence(req);
  }
  if (pathname === "/api/cleanup-failed-badge-upload") {
    return postCleanupFailedBadgeUpload(req);
  }
  if (pathname === "/api/reconcile-pending-badges") {
    return postReconcilePendingBadges(req);
  }
  if (pathname === "/api/reactivate-exhausted-badges") {
    return postReactivateExhaustedBadges(req);
  }

  return new Response(
    JSON.stringify({
      error: { code: "unavailable", message: `Unknown route ${pathname}` },
    }),
    { status: 404, headers: { "Content-Type": "application/json" } },
  );
};
const ids = vi.hoisted(() => ({ count: 0 }));
vi.mock("uuid", () => ({ v4: () => `generated-${++ids.count}` }));

const createMemoryStorage = (): Storage => {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, val: string) => {
      store.set(key, String(val));
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    get length() {
      return store.size;
    },
  } as Storage;
};

if (typeof globalThis.localStorage === "undefined") {
  globalThis.localStorage = createMemoryStorage();
}
if (typeof globalThis.sessionStorage === "undefined") {
  globalThis.sessionStorage = createMemoryStorage();
}

beforeAll(async () => {
  if (
    !(globalThis as { __EMULATOR_NETWORK_GUARD__?: boolean })
      .__EMULATOR_NETWORK_GUARD__
  ) {
    throw new Error("NETWORK_GUARD_REQUIRED: run npm run test:firebase");
  }
  vi.stubEnv("VITE_USE_FIREBASE_EMULATOR", "true");
  await login("b");
});
beforeEach(async () => {
  boundary.hook = undefined;
  boundary.calls = [];
  ids.count = 0;
  resetQuotaExceeded();
  clearSessionCaches();
  setVercelApiTestTransport(defaultIntegrationVercelApiTransport);
  localStorage?.clear?.();
  await login("a");
  await resetData();
});
afterEach(async () => {
  boundary.hook = undefined;
  await waitForPendingWrites(db);
  vi.useRealTimers();
});
afterAll(async () => {
  await terminate(db);
});
