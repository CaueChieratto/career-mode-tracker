import * as functions from "firebase-functions/v1";
import { getFirestore } from "firebase-admin/firestore";

const MAX_CAREER_ID_LENGTH = 128;

function hasAsciiControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

export async function handleDeleteCareerRecursiveRequest(options: {
  auth?: { uid?: string } | null;
  data: unknown;
  deletePath?: (uid: string, careerId: string) => Promise<void>;
}): Promise<{ success: true }> {
  const uid = options.auth?.uid?.trim();
  if (!uid) {
    throw new functions.https.HttpsError(
      "unauthenticated",
      "The function must be called while authenticated.",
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
    throw new functions.https.HttpsError(
      "invalid-argument",
      'The function must be called with one argument "careerId" containing the career ID to delete.',
    );
  }

  const careerId = rawCareerId;
  const performDelete =
    options.deletePath ??
    (async (ownerUid: string, targetCareerId: string) => {
      const db = getFirestore();
      const careerRef = db
        .collection("users")
        .doc(ownerUid)
        .collection("careers")
        .doc(targetCareerId);
      await db.recursiveDelete(careerRef);
    });

  functions.logger.info("Starting recursive delete", {
    operation: "deleteCareerRecursive",
    careerId,
  });
  try {
    await performDelete(uid, careerId);
    functions.logger.info("Finished recursive delete", {
      operation: "deleteCareerRecursive",
      careerId,
    });
    return { success: true };
  } catch (error) {
    functions.logger.error("Error during recursive delete", {
      operation: "deleteCareerRecursive",
      careerId,
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    throw new functions.https.HttpsError(
      "internal",
      "An error occurred while deleting the career.",
    );
  }
}
