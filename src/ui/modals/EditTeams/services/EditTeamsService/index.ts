import {
  getDocs,
  collection,
  updateDoc,
} from "firebase/firestore";
import { Career } from "../../../../../common/interfaces/Career";
import { Teams } from "../../../../../common/interfaces/Teams";
import { auth, db } from "../../../../../common/services/Firebase";
import { CloudinaryService } from "../../../../../common/services/CloudinaryService";
import { assertValidBadgePersistenceUrl } from "../../../../../common/validators";
import { withFirestoreRetry } from "../../../../../common/utils/firestoreRetry";
import { EditableTeam } from "../../types";

export const fetchAllTeamsFromCareers = async (): Promise<EditableTeam[]> => {
  const user = auth.currentUser;
  if (!user) return [];

  const careersRef = collection(db, `users/${user.uid}/careers`);
  const snapshot = await getDocs(careersRef);
  const teamMap = new Map<string, EditableTeam>();

  snapshot.docs.forEach((careerDoc) => {
    const careerData = careerDoc.data() as Career;
    if (!careerData.clubData) return;

    careerData.clubData.forEach((season) => {
      season.teams?.forEach((t) => {
        if (!teamMap.has(t.name)) {
          teamMap.set(t.name, {
            ...t,
            originalName: t.name,
            originalBadge: t.badge || "",
          });
        }
      });
    });
  });

  return Array.from(teamMap.values());
};

export const processTeamAction = async (
  team: EditableTeam,
  isDeleting: boolean,
): Promise<string | undefined> => {
  const user = auth.currentUser;
  if (!user) throw new Error("Usuário não autenticado");

  const careersRef = collection(db, `users/${user.uid}/careers`);
  const snapshot = await getDocs(careersRef);

  const docsToUpdate: Array<{
    ref: (typeof snapshot.docs)[number]["ref"];
    clubData: Career["clubData"];
  }> = [];
  const matchingCareerIds: string[] = [];

  snapshot.docs.forEach((careerDoc) => {
    const careerData = careerDoc.data() as Career;
    if (!careerData.clubData) return;

    const hasTeamInCareer = careerData.clubData.some((season) =>
      season.teams?.some((t) => t.name === team.originalName),
    );
    if (hasTeamInCareer) {
      matchingCareerIds.push(careerDoc.id);
      docsToUpdate.push({
        ref: careerDoc.ref,
        clubData: careerData.clubData,
      });
    }
  });

  let finalBadgeUrl = team.badge;
  let uploadedNewBadgeUrl: string | undefined;
  const hasNewUpload = Boolean(!isDeleting && team.file);

  if (!isDeleting && team.file) {
    const linkedCareerId = matchingCareerIds[0];
    if (!linkedCareerId) {
      throw new Error("Nenhuma carreira vinculada encontrada para atualizar este time.");
    }
    uploadedNewBadgeUrl = await CloudinaryService.uploadImage(team.file, {
      purpose: "editTeamsBadge",
      careerId: linkedCareerId,
    });
    finalBadgeUrl = uploadedNewBadgeUrl;
  }

  if (!isDeleting && finalBadgeUrl) {
    finalBadgeUrl = assertValidBadgePersistenceUrl(finalBadgeUrl, {
      uid: user.uid,
      isNewUpload: hasNewUpload,
      ...(hasNewUpload ? { allowedPurposes: ["editTeamsBadge"] } : {}),
    });
  }

  // Monta escritas preguiçosas para garantir que NENHUMA gravação Firestore seja
  // disparada antes da confirmação do lock via beginBadgePersistenceByUrl.
  const pendingWrites: Array<() => Promise<void>> = docsToUpdate.map(
    ({ ref, clubData }) => {
      const newClubData = (clubData || []).map((season) => {
        if (!season.teams) return season;

        const updatedTeams: Teams[] = [];
        season.teams.forEach((t) => {
          if (t.name === team.originalName) {
            if (!isDeleting) {
              updatedTeams.push({
                ...t,
                name: team.name,
                badge: finalBadgeUrl || t.badge,
              });
            }
          } else {
            updatedTeams.push(t);
          }
        });
        return { ...season, teams: updatedTeams };
      });

      return () =>
        withFirestoreRetry(
          () =>
            updateDoc(ref, {
              clubData: newClubData,
              updatedAt: Date.now(),
            }),
          2,
          200,
          undefined,
          uploadedNewBadgeUrl
            ? {
                beforeAttempt: () =>
                  CloudinaryService.assertBadgePersistenceLeaseActive(
                    uploadedNewBadgeUrl,
                  ),
              }
            : undefined,
        );
    },
  );

  try {
    if (uploadedNewBadgeUrl) {
      await CloudinaryService.beginBadgePersistenceByUrl(uploadedNewBadgeUrl);
    }
    // Executa gravações somente após a obtenção do lock; em falha parcial,
    // cleanupFailedUploadByUrl confere referências no Firestore antes de excluir.
    await Promise.all(pendingWrites.map((executeWrite) => executeWrite()));
    if (uploadedNewBadgeUrl) {
      CloudinaryService.assertBadgePersistenceLeaseActive(uploadedNewBadgeUrl);
      await CloudinaryService.commitBadgePersistenceByUrl(uploadedNewBadgeUrl);
    }
    return finalBadgeUrl;
  } catch (error) {
    if (uploadedNewBadgeUrl) {
      await CloudinaryService.cleanupFailedUploadByUrl(uploadedNewBadgeUrl);
    }
    throw error;
  } finally {
    if (uploadedNewBadgeUrl) {
      CloudinaryService.stopBadgePersistenceHeartbeat(uploadedNewBadgeUrl);
    }
  }
};
