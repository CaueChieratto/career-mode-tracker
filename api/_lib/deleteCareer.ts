import { ApiError } from "./errors.js";
import {
  getAdminFirestore,
  hasFullFirebaseAdminCredentials,
  isEmulatorEnvironment,
  resolveFirebaseProjectId,
} from "./firebaseAdmin.js";

const MAX_CAREER_ID_LENGTH = 128;
const FIRESTORE_DELETE_BATCH_LIMIT = 400;

function hasAsciiControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

function resolveFirestoreRestRootUrl(
  env: Record<string, string | undefined> = process.env,
): string {
  const emulatorHost = env.FIRESTORE_EMULATOR_HOST?.trim();
  if (emulatorHost && isEmulatorEnvironment(env)) {
    return `http://${emulatorHost}/v1`;
  }
  return "https://firestore.googleapis.com/v1";
}

function mapFirestoreRestError(status: number, fallbackMessage: string): ApiError {
  if (status === 401) {
    return new ApiError("unauthenticated", "Sessão inválida ou expirada.");
  }
  if (status === 403) {
    return new ApiError(
      "permission-denied",
      "Você não tem permissão para excluir esta carreira.",
    );
  }
  if (status === 502 || status === 503 || status === 504) {
    return new ApiError(
      "unavailable",
      "Firestore temporariamente indisponível. Tente novamente.",
    );
  }
  return new ApiError("internal", fallbackMessage);
}

const SEASON_SUBCOLLECTIONS = [
  "players",
  "academyPlayers",
  "table",
  "academyTournaments",
  "proposals",
  "finance",
] as const;

export async function deleteCareerViaUserTokenRest(options: {
  uid: string;
  careerId: string;
  bearerToken: string;
  projectId?: string;
  env?: Record<string, string | undefined>;
  fetcher?: typeof fetch;
}): Promise<void> {
  const env = options.env ?? process.env;
  const projectId = (options.projectId ?? resolveFirebaseProjectId(env)).trim();
  if (!projectId || !/^[a-z0-9-]+$/i.test(projectId)) {
    throw new ApiError(
      "failed-precondition",
      "FIREBASE_PROJECT_ID inválido para exclusão da carreira.",
    );
  }

  const token = options.bearerToken.trim();
  if (!token) {
    throw new ApiError(
      "unauthenticated",
      "Autenticação obrigatória para excluir a carreira.",
    );
  }

  const restRoot = resolveFirestoreRestRootUrl(env);
  const fetcher = options.fetcher ?? fetch;
  const headers = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };

  const databaseRoot = `projects/${encodeURIComponent(projectId)}/databases/(default)/documents`;
  const careerDocName = `${databaseRoot}/users/${encodeURIComponent(options.uid)}/careers/${encodeURIComponent(options.careerId)}`;

  const listDocumentsInCollection = async (
    parentDocName: string,
    collectionId: string,
  ): Promise<string[]> => {
    const docNames: string[] = [];
    let pageToken: string | undefined;

    do {
      const params = new URLSearchParams({
        pageSize: "200",
        "mask.fieldPaths": "__name__",
      });
      if (pageToken) {
        params.set("pageToken", pageToken);
      }

      const response = await fetcher(
        `${restRoot}/${parentDocName}/${encodeURIComponent(collectionId)}?${params.toString()}`,
        {
          method: "GET",
          headers: {
            Authorization: `Bearer ${token}`,
          },
        },
      );

      if (response.status === 404) {
        return docNames;
      }
      if (!response.ok) {
        throw mapFirestoreRestError(
          response.status,
          "Falha ao listar documentos da carreira para exclusão.",
        );
      }

      const payload = (await response.json()) as {
        documents?: Array<{ name?: unknown }>;
        nextPageToken?: unknown;
      };
      if (Array.isArray(payload.documents)) {
        for (const docItem of payload.documents) {
          if (typeof docItem?.name === "string" && docItem.name) {
            docNames.push(docItem.name);
          }
        }
      }
      pageToken =
        typeof payload.nextPageToken === "string" && payload.nextPageToken
          ? payload.nextPageToken
          : undefined;
    } while (pageToken);

    return docNames;
  };

  // 1. Descobre temporadas a partir do documento da carreira (clubData) e da subcoleção seasons
  const seasonIds = new Set<string>();
  const careerDocResponse = await fetcher(`${restRoot}/${careerDocName}`, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
  if (careerDocResponse.ok) {
    const careerDocJson = (await careerDocResponse.json()) as {
      fields?: {
        clubData?: {
          arrayValue?: {
            values?: Array<{
              mapValue?: {
                fields?: {
                  id?: { stringValue?: string };
                };
              };
            }>;
          };
        };
      };
    };
    const clubDataValues =
      careerDocJson.fields?.clubData?.arrayValue?.values ?? [];
    for (const item of clubDataValues) {
      const id = item?.mapValue?.fields?.id?.stringValue;
      if (typeof id === "string" && id.trim()) {
        seasonIds.add(id.trim());
      }
    }
  } else if (careerDocResponse.status !== 404) {
    throw mapFirestoreRestError(
      careerDocResponse.status,
      "Falha ao consultar metadados da carreira para exclusão.",
    );
  }

  const seasonDocs = await listDocumentsInCollection(careerDocName, "seasons");
  for (const sDocName of seasonDocs) {
    const segment = sDocName.split("/").pop();
    if (segment) {
      seasonIds.add(decodeURIComponent(segment));
    }
  }

  const playerStatsDocs: string[] = [];
  const matchDocs: string[] = [];
  const seasonSubcollectionDocs: string[] = [];
  const seasonDocNames: string[] = [];

  for (const seasonId of seasonIds) {
    const seasonDocName = `${careerDocName}/seasons/${encodeURIComponent(seasonId)}`;
    seasonDocNames.push(seasonDocName);

    const matchesInSeason = await listDocumentsInCollection(
      seasonDocName,
      "matches",
    );
    matchDocs.push(...matchesInSeason);

    const statsPerMatch = await Promise.all(
      matchesInSeason.map((mDocName) =>
        listDocumentsInCollection(mDocName, "playerStats"),
      ),
    );
    for (const stats of statsPerMatch) {
      playerStatsDocs.push(...stats);
    }

    const otherSubcollections = await Promise.all(
      SEASON_SUBCOLLECTIONS.map((subName) =>
        listDocumentsInCollection(seasonDocName, subName),
      ),
    );
    for (const docs of otherSubcollections) {
      seasonSubcollectionDocs.push(...docs);
    }
  }

  // Exclusão estritamente bottom-up: folhas antes do documento raiz da carreira
  const docsToDelete: string[] = [
    ...playerStatsDocs,
    ...matchDocs,
    ...seasonSubcollectionDocs,
    ...seasonDocNames,
    careerDocName,
  ];

  for (let i = 0; i < docsToDelete.length; i += FIRESTORE_DELETE_BATCH_LIMIT) {
    const chunk = docsToDelete.slice(i, i + FIRESTORE_DELETE_BATCH_LIMIT);
    const response = await fetcher(`${restRoot}/${databaseRoot}:commit`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        writes: chunk.map((name) => ({ delete: name })),
      }),
    });

    if (!response.ok) {
      throw mapFirestoreRestError(
        response.status,
        "Falha ao confirmar a exclusão dos documentos da carreira.",
      );
    }
  }
}

export async function handleDeleteCareerRecursiveRequest(options: {
  auth?: { uid?: string } | null;
  data: unknown;
  bearerToken?: string | null;
  deletePath?: (uid: string, careerId: string) => Promise<void>;
}): Promise<{ success: true }> {
  const uid = options.auth?.uid?.trim();
  if (!uid) {
    throw new ApiError(
      "unauthenticated",
      "Autenticação obrigatória para excluir a carreira.",
    );
  }

  const rawCareerId =
    options.data &&
    typeof options.data === "object" &&
    !Array.isArray(options.data)
      ? (options.data as { careerId?: unknown }).careerId
      : undefined;

  if (
    typeof rawCareerId !== "string" ||
    rawCareerId.trim() === "" ||
    rawCareerId.length > MAX_CAREER_ID_LENGTH ||
    hasAsciiControlChars(rawCareerId) ||
    rawCareerId.includes("/") ||
    rawCareerId.includes("\\") ||
    rawCareerId === "." ||
    rawCareerId === ".." ||
    rawCareerId.includes("..")
  ) {
    throw new ApiError(
      "invalid-argument",
      'Parâmetro "careerId" inválido ou ausente.',
    );
  }

  const careerId = rawCareerId;
  const performDelete =
    options.deletePath ??
    (async (ownerUid: string, targetCareerId: string) => {
      if (
        !hasFullFirebaseAdminCredentials() &&
        options.bearerToken
      ) {
        await deleteCareerViaUserTokenRest({
          uid: ownerUid,
          careerId: targetCareerId,
          bearerToken: options.bearerToken,
        });
        return;
      }

      const db = getAdminFirestore();
      const careerRef = db
        .collection("users")
        .doc(ownerUid)
        .collection("careers")
        .doc(targetCareerId);
      await db.recursiveDelete(careerRef);
    });

  try {
    await performDelete(uid, careerId);
    return { success: true };
  } catch (error) {
    if (error instanceof ApiError) {
      throw error;
    }
    throw new ApiError(
      "internal",
      "An error occurred while deleting the career.",
    );
  }
}
