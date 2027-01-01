import { createProtectedPostRoute } from "./_lib/httpWrapper.js";
import {
  extractBearerToken,
  readBoundedJsonBody,
  type AuthVerificationDeps,
} from "./_lib/security.js";
import { handleDeleteCareerRecursiveRequest } from "./_lib/deleteCareer.js";

export const maxDuration = 300;

export function createDeleteCareerRoute(deps: {
  authDeps?: AuthVerificationDeps;
  deletePath?: (uid: string, careerId: string) => Promise<void>;
} = {}) {
  return createProtectedPostRoute(async ({ request, caller }) => {
    const data = await readBoundedJsonBody(request);
    const bearerToken = extractBearerToken(request.headers.get("authorization"));
    return handleDeleteCareerRecursiveRouteCompat({
      uid: caller.uid,
      data,
      bearerToken,
      deletePath: deps.deletePath,
    });
  }, deps.authDeps);
}

function handleDeleteCareerRecursiveRouteCompat(params: {
  uid: string;
  data: unknown;
  bearerToken: string | null;
  deletePath?: (uid: string, careerId: string) => Promise<void>;
}) {
  return handleDeleteCareerRecursiveRequest({
    auth: { uid: params.uid },
    data: params.data,
    bearerToken: params.bearerToken,
    deletePath: params.deletePath,
  });
}

const route = createDeleteCareerRoute();
export const OPTIONS = route.OPTIONS;
export const POST = route.POST;
