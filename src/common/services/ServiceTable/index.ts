import { reconcileMatch } from "./reconcileMatch";
import {
  collection,
  doc,
  setDoc,
  getDocs,
  deleteDoc,
} from "firebase/firestore";
import { updateCareerFirestore } from "../../helpers/Setters";
import { auth, db } from "../Firebase";
import { TableTeamData } from "../../interfaces/TableTeamData";
import { assertValidTableRowInput } from "../../validators";

type NewTableTeamData = Omit<TableTeamData, "id"> & {
  id?: string;
};

export const ServiceTable = {
  reconcileMatch,
  getTableBySeason: async (
    careerId: string,
    seasonId: string,
  ): Promise<TableTeamData[]> => {
    const user = auth.currentUser;
    if (!user) throw new Error("Usuário não autenticado");

    const tableRef = collection(
      db,
      `users/${user.uid}/careers/${careerId}/seasons/${seasonId}/table`,
    );

    const snapshot = await getDocs(tableRef);
    return snapshot.docs.map((doc) => doc.data() as TableTeamData);
  },

  addTeamToTable: async (
    careerId: string,
    seasonId: string,
    teamData: NewTableTeamData,
  ): Promise<void> => {
    const user = auth.currentUser;
    if (!user) throw new Error("Usuário não autenticado");
    assertValidTableRowInput(teamData);

    const tableRef = collection(
      db,
      `users/${user.uid}/careers/${careerId}/seasons/${seasonId}/table`,
    );

    const teamRef = teamData.id ? doc(tableRef, teamData.id) : doc(tableRef);

    const newTeamData: TableTeamData = {
      ...teamData,
      id: teamRef.id,
    };

    await setDoc(teamRef, newTeamData);

    await updateCareerFirestore(user.uid, careerId, {
      updatedAt: Date.now(),
    });
  },

  updateTeamInTable: async (
    careerId: string,
    seasonId: string,
    teamId: string,
    updatedData: Partial<TableTeamData>,
  ): Promise<void> => {
    const user = auth.currentUser;
    if (!user) throw new Error("Usuário não autenticado");
    assertValidTableRowInput(updatedData);

    const teamRef = doc(
      db,
      `users/${user.uid}/careers/${careerId}/seasons/${seasonId}/table`,
      teamId,
    );

    await setDoc(teamRef, updatedData, { merge: true });
    await updateCareerFirestore(user.uid, careerId, { updatedAt: Date.now() });
  },

  deleteTeamFromTable: async (
    careerId: string,
    seasonId: string,
    teamId: string,
  ): Promise<void> => {
    const user = auth.currentUser;
    if (!user) throw new Error("Usuário não autenticado");

    const teamRef = doc(
      db,
      `users/${user.uid}/careers/${careerId}/seasons/${seasonId}/table`,
      teamId,
    );

    await deleteDoc(teamRef);
    await updateCareerFirestore(user.uid, careerId, { updatedAt: Date.now() });
  },
};
