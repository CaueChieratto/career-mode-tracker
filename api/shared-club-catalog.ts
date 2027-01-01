import { createProtectedPostRoute } from "./_lib/httpWrapper.js";
import {
  extractBearerToken,
  readBoundedJsonBody,
  type AuthVerificationDeps,
} from "./_lib/security.js";
import { fetchSharedClubCatalog } from "./_lib/sharedClubCatalog.js";

export function createSharedClubCatalogRoute(deps: {
  authDeps?: AuthVerificationDeps;
  getSpecialUserId?: () => string;
  loadCareers?: (uid: string) => Promise<unknown[]>;
  now?: () => number;
} = {}) {
  return createProtectedPostRoute(async ({ request }) => {
    await readBoundedJsonBody(request);
    const bearerToken = extractBearerToken(request.headers.get("authorization"));
    return fetchSharedClubCatalog({
      specialUserId:
        deps.getSpecialUserId?.() ??
        process.env.SHARED_CATALOG_UID ??
        process.env.VITE_SPECIAL_USER_ID ??
        "",
      bearerToken,
      loadCareers: deps.loadCareers,
      now: deps.now,
    });
  }, deps.authDeps);
}

const route = createSharedClubCatalogRoute();
export const OPTIONS = route.OPTIONS;
export const POST = route.POST;
