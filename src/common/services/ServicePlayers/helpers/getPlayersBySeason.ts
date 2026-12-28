import { collection, getDocs } from "firebase/firestore";
import { Players } from "../../../interfaces/playersInfo/players";
import { db } from "../../Firebase";
import { requireAuth } from "./authHelpers";
import { parseFirestoreDate } from "./dateHelpers";

export const parsePlayerDocData = (
  data: Record<string, unknown>,
  fallbackId?: string,
): Players => {
  const parsedContracts = (
    (data.contract as Record<string, unknown>[]) || []
  ).map((c) => ({
    ...c,
    dataArrival: parseFirestoreDate(c.dataArrival),
    dataExit: parseFirestoreDate(c.dataExit),
  }));
  return {
    ...data,
    ...(fallbackId && !data.id ? { id: fallbackId } : {}),
    contract: parsedContracts,
  } as Players;
};

export const getPlayersBySeason = async (
  careerId: string,
  seasonId: string,
): Promise<Players[]> => {
  const user = requireAuth();
  const playersRef = collection(
    db,
    `users/${user.uid}/careers/${careerId}/seasons/${seasonId}/players`,
  );
  const snapshot = await getDocs(playersRef);

  return snapshot.docs.map((doc) =>
    parsePlayerDocData(doc.data() as Record<string, unknown>, doc.id),
  );
};

