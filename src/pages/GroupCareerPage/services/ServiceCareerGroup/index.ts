import { doc, getDoc, updateDoc } from "firebase/firestore";
import { getCareerById } from "../../../../common/helpers/Getters";
import { CareerGroup } from "../../../../common/interfaces/CareerGroup";
import { auth, db } from "../../../../common/services/Firebase";

export const ServiceCareerGroup = {
  getById: async (groupId: string): Promise<CareerGroup | null> => {
    const user = auth.currentUser;

    if (!user) {
      throw new Error("Usuário não autenticado");
    }

    const groupRef = doc(db, `users/${user.uid}/careerGroups/${groupId}`);
    const snap = await getDoc(groupRef);

    if (!snap.exists()) {
      return null;
    }

    const data = snap.data();
    const careerIds: string[] = data.careerIds || [];

    const careers = (
      await Promise.all(
        careerIds.map(async (id) => {
          try {
            return await getCareerById(user.uid, id);
          } catch (error) {
            if (!(error instanceof Error) || !("code" in error) || error.code !== "career/not-found") {
              throw error;
            }
            console.warn(
              error,
              `Carreira ${id} não encontrada no grupo ${groupId}`,
            );
            return null;
          }
        }),
      )
    ).filter((career): career is NonNullable<typeof career> => career !== null);

    const validCareers = careers.filter(
      (career): career is NonNullable<typeof career> => career !== null,
    );

    if (validCareers.length < careerIds.length) {
      const validCareerIds = validCareers.map((c) => c.id);
      try {
        await updateDoc(groupRef, { careerIds: validCareerIds });
      } catch (updateError) {
        console.error("Erro ao limpar IDs órfãos do grupo:", updateError);
      }
    }

    return {
      id: groupId,
      managerName: data.managerName,
      careers,
      careerIds,
      createdAt: data.createdAt?.toDate
        ? data.createdAt.toDate()
        : new Date(data.createdAt),
      updatedAt: data.updatedAt,
    };
  },

  revalidateIfStale: async (
    groupId: string,
    currentSave: CareerGroup,
  ): Promise<CareerGroup | null> => {
    const user = auth.currentUser;
    if (!user) {
      throw new Error("Usuário não autenticado");
    }

    const groupRef = doc(db, `users/${user.uid}/careerGroups/${groupId}`);
    const snap = await getDoc(groupRef);

    if (!snap.exists()) {
      return null;
    }

    const data = snap.data();
    const remoteIds: string[] = data.careerIds || [];
    const localIds: string[] = currentSave.careerIds || [];
    const idsMatch =
      remoteIds.length === localIds.length &&
      remoteIds.every((id, idx) => id === localIds[idx]);

    const hasHydratedCareers =
      currentSave.careers.length === remoteIds.length &&
      currentSave.careers.every(
        (c) =>
          !c.clubData?.length ||
          c.clubData.every(
            (s) => Array.isArray(s.matches) && Array.isArray(s.players),
          ),
      );

    if (
      idsMatch &&
      hasHydratedCareers &&
      data.updatedAt !== undefined &&
      currentSave.updatedAt !== undefined &&
      data.updatedAt === currentSave.updatedAt
    ) {
      return currentSave;
    }

    return ServiceCareerGroup.getById(groupId);
  },
};
