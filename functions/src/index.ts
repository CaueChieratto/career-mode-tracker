import * as functions from "firebase-functions/v1";
import { defineSecret } from "firebase-functions/params";
import { initializeApp } from "firebase-admin/app";
import { handleGetFootballDataTeamsCatalogRequest } from "./footballDataCatalog";
import { fetchSharedClubCatalog } from "./sharedClubCatalog";
import { handleDeleteCareerRecursiveRequest } from "./deleteCareer";
import {
  handleCleanupFailedBadgeUploadRequest,
  handleConfirmBadgePersistenceRequest,
  handleReactivateExhaustedBadgeReceiptsRequest,
  handleReconcilePendingBadgeUploadsRequest,
  handleUploadBadgeImageRequest,
} from "./cloudinaryUpload";

initializeApp();

const footballDataApiToken = defineSecret("FOOTBALL_DATA_API_TOKEN");
const cloudinaryApiSecret = defineSecret("CLOUDINARY_API_SECRET");
const enforceAppCheckInProd =
  process.env.ENABLE_APP_CHECK_ENFORCEMENT === "true";

export const getSharedClubCatalog = functions
  .region("us-central1")
  .runWith({
    enforceAppCheck: enforceAppCheckInProd,
    timeoutSeconds: 30,
    memory: "256MB",
    maxInstances: 10,
  })
  .https.onCall(async (_data, context) => {
    if (!context.auth) {
      throw new functions.https.HttpsError(
        "unauthenticated",
        "The function must be called while authenticated.",
      );
    }

    return fetchSharedClubCatalog({
      specialUserId: process.env.SHARED_CATALOG_UID ?? "",
    });
  });

export const getFootballDataTeamsCatalog = functions
  .region("us-central1")
  .runWith({
    enforceAppCheck: enforceAppCheckInProd,
    secrets: [footballDataApiToken],
    timeoutSeconds: 30,
    memory: "256MB",
    maxInstances: 5,
  })
  .https.onCall(async (_data, context) => {
    return handleGetFootballDataTeamsCatalogRequest({
      auth: context.auth,
      specialUserId: process.env.SHARED_CATALOG_UID ?? "",
      apiToken: footballDataApiToken.value(),
    });
  });

export const deleteCareerRecursive = functions
  .region("us-central1")
  .runWith({
    enforceAppCheck: enforceAppCheckInProd,
    timeoutSeconds: 120,
    memory: "512MB",
    maxInstances: 10,
  })
  .https.onCall(async (data, context) => {
    return handleDeleteCareerRecursiveRequest({
      auth: context.auth,
      data,
    });
  });

export const uploadBadgeImage = functions
  .region("us-central1")
  .runWith({
    enforceAppCheck: enforceAppCheckInProd,
    secrets: [cloudinaryApiSecret],
    timeoutSeconds: 30,
    memory: "512MB",
    maxInstances: 10,
  })
  .https.onCall(async (data, context) => {
    return handleUploadBadgeImageRequest({
      auth: context.auth,
      data,
      cloudName: process.env.CLOUDINARY_CLOUD_NAME ?? "",
      apiKey: process.env.CLOUDINARY_API_KEY ?? "",
      apiSecret: cloudinaryApiSecret.value(),
    });
  });

export const confirmBadgePersistence = functions
  .region("us-central1")
  .runWith({
    enforceAppCheck: enforceAppCheckInProd,
    timeoutSeconds: 30,
    memory: "256MB",
    maxInstances: 10,
  })
  .https.onCall(async (data, context) => {
    return handleConfirmBadgePersistenceRequest({
      auth: context.auth,
      data,
    });
  });

export const cleanupFailedBadgeUpload = functions
  .region("us-central1")
  .runWith({
    enforceAppCheck: enforceAppCheckInProd,
    secrets: [cloudinaryApiSecret],
    timeoutSeconds: 30,
    memory: "256MB",
    maxInstances: 10,
  })
  .https.onCall(async (data, context) => {
    return handleCleanupFailedBadgeUploadRequest({
      auth: context.auth,
      data,
      cloudName: process.env.CLOUDINARY_CLOUD_NAME ?? "",
      apiKey: process.env.CLOUDINARY_API_KEY ?? "",
      apiSecret: cloudinaryApiSecret.value(),
    });
  });

export const reconcilePendingBadgeUploads = functions
  .region("us-central1")
  .runWith({
    enforceAppCheck: enforceAppCheckInProd,
    secrets: [cloudinaryApiSecret],
    timeoutSeconds: 60,
    memory: "256MB",
    maxInstances: 5,
  })
  .https.onCall(async (data, context) => {
    return handleReconcilePendingBadgeUploadsRequest({
      mode: "user",
      auth: context.auth,
      data,
      cloudName: process.env.CLOUDINARY_CLOUD_NAME ?? "",
      apiKey: process.env.CLOUDINARY_API_KEY ?? "",
      apiSecret: cloudinaryApiSecret.value(),
    });
  });

export const reactivateExhaustedBadgeUploads = functions
  .region("us-central1")
  .runWith({
    enforceAppCheck: enforceAppCheckInProd,
    timeoutSeconds: 60,
    memory: "256MB",
    maxInstances: 5,
  })
  .https.onCall(async (data, context) => {
    return handleReactivateExhaustedBadgeReceiptsRequest({
      mode: "user",
      auth: context.auth,
      data,
    });
  });

export const reconcileOrphanBadgeReceiptsScheduled = functions
  .region("us-central1")
  .runWith({
    secrets: [cloudinaryApiSecret],
    timeoutSeconds: 60,
    memory: "256MB",
    maxInstances: 1,
  })
  .pubsub.schedule("every 15 minutes")
  .onRun(async () => {
    await handleReconcilePendingBadgeUploadsRequest({
      mode: "scheduled",
      cloudName: process.env.CLOUDINARY_CLOUD_NAME ?? "",
      apiKey: process.env.CLOUDINARY_API_KEY ?? "",
      apiSecret: cloudinaryApiSecret.value(),
    });
  });
