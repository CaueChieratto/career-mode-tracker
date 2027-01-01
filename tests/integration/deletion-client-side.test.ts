import { expect, it, vi, beforeEach } from "vitest";
import {
  deleteCareerClientTree,
  deleteCareerFromFirestore,
  deleteCareerLocalStorage,
} from "../../src/common/helpers/Deleters";
import {
  academyPlayer,
  career,
  match,
  player,
  season,
  stat,
} from "../../src/test/factories/domain";
import { auth } from "./firebaseClient";
import { login, put, read, seedCareer } from "./helpers";

import {
  setVercelApiTestTransport,
} from "../../src/common/services/VercelApiClient";
import { defaultIntegrationVercelApiTransport } from "./setup";

let apiDeleteCallCount = 0;

// Mock localStorage para o ambiente Node dos testes
class MemoryStorage implements Storage {
  private store = new Map<string, string>();
  get length() {
    return this.store.size;
  }
  clear() {
    this.store.clear();
  }
  getItem(key: string) {
    return this.store.get(key) ?? null;
  }
  key(index: number) {
    return Array.from(this.store.keys())[index] ?? null;
  }
  removeItem(key: string) {
    this.store.delete(key);
  }
  setItem(key: string, value: string) {
    this.store.set(key, String(value));
  }
}

beforeEach(() => {
  apiDeleteCallCount = 0;
  setVercelApiTestTransport(async (input, init) => {
    if (input.includes("/api/delete-career")) {
      apiDeleteCallCount += 1;
    }
    return defaultIntegrationVercelApiTransport(input, init);
  });
  globalThis.localStorage = new MemoryStorage();
});

const careerPathFor = (cId: string, uid = auth.currentUser!.uid) =>
  `users/${uid}/careers/${cId}`;
const seasonPathFor = (cId: string, sId: string, uid = auth.currentUser!.uid) =>
  `${careerPathFor(cId, uid)}/seasons/${sId}`;
const matchPathFor = (
  cId: string,
  sId: string,
  mId: string,
  uid = auth.currentUser!.uid,
) => `${seasonPathFor(cId, sId, uid)}/matches/${mId}`;

async function populateFullTree(careerId = "c1") {
  await login("a");
  const uid = auth.currentUser!.uid;

  await seedCareer(
    career({
      id: careerId,
      clubData: [season({ id: "s1" })],
    }),
  );

  const docs = [
    [seasonPathFor(careerId, "s1", uid), { id: "s1" }],
    [matchPathFor(careerId, "s1", "m1", uid), match({ matchesId: "m1" })],
    [
      `${matchPathFor(careerId, "s1", "m1", uid)}/playerStats/p1`,
      stat({ playerId: "p1" }),
    ],
    [`${seasonPathFor(careerId, "s1", uid)}/players/p1`, player({ id: "p1" })],
    [`${seasonPathFor(careerId, "s1", uid)}/table/t1`, { id: "t1", points: 3 }],
    [
      `${seasonPathFor(careerId, "s1", uid)}/academyPlayers/a1`,
      academyPlayer({ id: "a1" }),
    ],
    [
      `${seasonPathFor(careerId, "s1", uid)}/academyTournaments/tour1`,
      { id: "tour1" },
    ],
  ] as const;

  for (const [path, data] of docs) {
    await put(path, data);
  }

  return { uid, docs: docs.map(([path]) => path) };
}

it("modo Emulator usa o backend Vercel /api/delete-career com recursiveDelete", async () => {
  await populateFullTree("c-emu");
  const initialCallCount = apiDeleteCallCount;

  // No modo padrão de teste, VITE_USE_FIREBASE_EMULATOR === "true"
  expect(import.meta.env.VITE_USE_FIREBASE_EMULATOR).toBe("true");

  await deleteCareerFromFirestore("c-emu");

  // Prova que chamou a rota /api/delete-career
  expect(apiDeleteCallCount).toBe(initialCallCount + 1);
});

it("modo real sem VITE_ALLOW_REAL_MANUAL_DELETE=true tambem usa a rota /api/delete-career", async () => {
  await populateFullTree("c-protect");
  const initialCallCount = apiDeleteCallCount;

  try {
    // Simula ambiente de produção sem a flag legada
    vi.stubEnv("VITE_USE_FIREBASE_EMULATOR", "false");
    vi.stubEnv("VITE_ALLOW_REAL_MANUAL_DELETE", "false");

    await deleteCareerFromFirestore("c-protect");

    // Garante que usou a rota backend autoritativa, sem contorno client-side
    expect(apiDeleteCallCount).toBe(initialCallCount + 1);
  } finally {
    vi.unstubAllEnvs();
  }
});

it("fluxo client-side apaga toda a arvore canonica (career, seasons, players, academy, table, tournaments, matches, playerStats)", async () => {
  const { uid, docs } = await populateFullTree("c-canonical");

  // Salva chaves no localStorage para testar limpeza seletiva
  localStorage.setItem("colorSaved_c-canonical", JSON.stringify(["#fff"]));
  localStorage.setItem("colorSaved_c-other", JSON.stringify(["#000"]));

  await deleteCareerClientTree(uid, "c-canonical");
  deleteCareerLocalStorage("c-canonical");

  // Garante que a raiz e todos os ramos foram apagados
  expect(await read(careerPathFor("c-canonical", uid))).toBeUndefined();
  for (const docPath of docs) {
    expect(await read(docPath)).toBeUndefined();
  }

  // LocalStorage: somente a carreira excluída é limpa
  expect(localStorage.getItem("colorSaved_c-canonical")).toBeNull();
  expect(localStorage.getItem("colorSaved_c-other")).not.toBeNull();
});

it("temporada existente no Firestore mas ausente de clubData tambem e removida", async () => {
  const { uid } = await populateFullTree("c-orphan");

  // Semeia temporada fantasma e jogador que não constam em clubData
  const orphanSeasonPath = `users/${uid}/careers/c-orphan/seasons/s-ghost`;
  const orphanPlayerPath = `${orphanSeasonPath}/players/p-ghost`;
  await put(orphanSeasonPath, { id: "s-ghost" });
  await put(orphanPlayerPath, { id: "p-ghost", name: "Fantasma" });

  expect(await read(orphanSeasonPath)).toBeDefined();
  expect(await read(orphanPlayerPath)).toBeDefined();

  await deleteCareerClientTree(uid, "c-orphan");

  expect(await read(careerPathFor("c-orphan", uid))).toBeUndefined();
  expect(await read(orphanSeasonPath)).toBeUndefined();
  expect(await read(orphanPlayerPath)).toBeUndefined();
});

it("falha intermediaria em batch nao apaga a raiz prematuramente e retry consegue concluir", async () => {
  const { uid, docs } = await populateFullTree("c-retry");

  let failOnce = true;
  const failingBatchCommit = async (
    batch: Parameters<Parameters<typeof deleteCareerClientTree>[2] & {}>[0],
  ) => {
    if (failOnce) {
      failOnce = false;
      throw new Error("Erro de rede simulado no lote intermediario");
    }
    await batch.commit();
  };

  // Primeira tentativa: deve falhar no primeiro lote
  await expect(
    deleteCareerClientTree(uid, "c-retry", failingBatchCommit),
  ).rejects.toThrow("Erro de rede simulado no lote intermediario");

  // A raiz da carreira NÃO pode ter sido apagada prematuramente
  expect(await read(careerPathFor("c-retry", uid))).toBeDefined();

  // Retry com execução normal deve concluir e apagar tudo inclusive a raiz
  await deleteCareerClientTree(uid, "c-retry");

  expect(await read(careerPathFor("c-retry", uid))).toBeUndefined();
  for (const docPath of docs) {
    expect(await read(docPath)).toBeUndefined();
  }
});

it("mesmo com VITE_ALLOW_REAL_MANUAL_DELETE=true no modo real, usa exclusivamente a rota /api/delete-career", async () => {
  await populateFullTree("c-realmode");
  const initialCallCount = apiDeleteCallCount;

  try {
    vi.stubEnv("VITE_USE_FIREBASE_EMULATOR", "false");
    vi.stubEnv("VITE_ALLOW_REAL_MANUAL_DELETE", "true");

    await deleteCareerFromFirestore("c-realmode");

    // Prova que chamou /api/delete-career e não executou contorno client-side
    expect(apiDeleteCallCount).toBe(initialCallCount + 1);
  } finally {
    vi.unstubAllEnvs();
  }
});
