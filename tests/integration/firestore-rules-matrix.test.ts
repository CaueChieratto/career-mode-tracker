import { describe, expect, it } from "vitest";
import { signOut } from "firebase/auth";
import {
  collection,
  deleteDoc,
  doc,
  getDocFromServer,
  getDocsFromServer,
  setDoc,
  updateDoc,
} from "firebase/firestore";
import { auth, db } from "./firebaseClient";
import { login, users } from "./helpers";
import { FIRESTORE_AUTHORIZATION_MATRIX } from "./firestoreAuthorizationMatrix";

describe("Matriz de Autorização Firestore (Frente E — Isolamento por UID)", () => {
  it.each(FIRESTORE_AUTHORIZATION_MATRIX)(
    "permite operações do proprietário e bloqueia acesso cruzado e anônimo em $pathPattern",
    async (spec) => {
      await login("a");
      const uidA = users.a;
      const docPath = spec.buildPath(uidA);
      const ref = doc(db, docPath);

      // 1. Proprietário autenticado: create, get, list (quando aplicável), update
      await setDoc(ref, spec.seedData);
      const ownSnap = await getDocFromServer(ref);
      expect(ownSnap.exists()).toBe(true);

      if (spec.ownerAllowed.includes("list")) {
        const colPath = docPath.slice(0, docPath.lastIndexOf("/"));
        const colSnap = await getDocsFromServer(collection(db, colPath));
        expect(colSnap.docs.length).toBeGreaterThanOrEqual(1);
      }

      await updateDoc(ref, spec.updateData);
      const updatedSnap = await getDocFromServer(ref);
      expect(updatedSnap.data()).toMatchObject(spec.updateData);

      // 2. Usuário autenticado diferente (cross-UID): TODAS as operações negadas
      await login("b");
      await expect(getDocFromServer(ref)).rejects.toMatchObject({
        code: "permission-denied",
      });
      await expect(
        getDocsFromServer(collection(db, docPath.slice(0, docPath.lastIndexOf("/")))),
      ).rejects.toMatchObject({
        code: "permission-denied",
      });
      await expect(setDoc(ref, spec.seedData)).rejects.toMatchObject({
        code: "permission-denied",
      });
      await expect(updateDoc(ref, spec.updateData)).rejects.toMatchObject({
        code: "permission-denied",
      });
      await expect(deleteDoc(ref)).rejects.toMatchObject({
        code: "permission-denied",
      });

      // 3. Usuário não autenticado: TODAS as operações negadas
      await signOut(auth);
      await expect(getDocFromServer(ref)).rejects.toMatchObject({
        code: "permission-denied",
      });
      await expect(setDoc(ref, spec.seedData)).rejects.toMatchObject({
        code: "permission-denied",
      });
      await expect(updateDoc(ref, spec.updateData)).rejects.toMatchObject({
        code: "permission-denied",
      });
      await expect(deleteDoc(ref)).rejects.toMatchObject({
        code: "permission-denied",
      });

      // 4. Proprietário consegue excluir documento criado
      await login("a");
      await deleteDoc(ref);
      const deletedSnap = await getDocFromServer(ref);
      expect(deletedSnap.exists()).toBe(false);
    },
  );
});
