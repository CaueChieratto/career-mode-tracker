import { createProtectedPostRoute } from "./_lib/httpWrapper.js";
import { readBoundedJsonBody, type AuthVerificationDeps } from "./_lib/security.js";
import {
  handleGetFootballDataTeamsCatalogRequest,
  type UpstreamFetcher,
} from "./_lib/footballDataCatalog.js";

export function createFootballDataCatalogRoute(deps: {
  authDeps?: AuthVerificationDeps;
  getSpecialUserId?: () => string;
  getApiToken?: () => string;
  fetcher?: UpstreamFetcher;
  now?: () => number;
  timeoutMs?: number;
} = {}) {
  return createProtectedPostRoute(async ({ request, caller }) => {
    await readBoundedJsonBody(request);
    return handleGetFootballDataTeamsCatalogRequest({
      auth: { uid: caller.uid },
      specialUserId:
        deps.getSpecialUserId?.() ??
        process.env.SHARED_CATALOG_UID ??
        process.env.VITE_SPECIAL_USER_ID ??
        "",
      apiToken:
        deps.getApiToken?.() ?? process.env.FOOTBALL_DATA_API_TOKEN ?? "",
      fetcher: deps.fetcher,
      now: deps.now,
      timeoutMs: deps.timeoutMs,
    });
  }, deps.authDeps);
}

const route = createFootballDataCatalogRoute();
export const OPTIONS = route.OPTIONS;
export const POST = route.POST;
