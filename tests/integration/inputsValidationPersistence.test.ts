import { expect, it } from "vitest";
import { ServiceCareer } from "../../src/common/services/ServiceCareer";
import { ServiceFinance } from "../../src/common/services/ServiceFinance";
import { ServiceMatches } from "../../src/common/services/ServiceMatches";
import { AcademyService } from "../../src/pages/Academy/layouts/AcademyContent/services/AcademyService";
import { career, season } from "../../src/test/factories/domain";
import { boundary } from "./firestoreBoundary";
import { careerPath, deferred, list, put, read, resetData, seasonPath, seedCareer } from "./helpers";

it("preserva caracteres especiais/Unicode e bloqueia entradas inválidas no Firestore Emulator", async () => {
  await seedCareer(
    career({
      id: "c1",
      clubName: "FC Barcelona & Co.",
      managerName: "Hans-Dieter 'Hansi' Flick",
      clubData: [season({ id: "s1", seasonNumber: 1 })],
    }),
  );

  // 1. Carreira: rejeita nome vazio/controle e aceita caracteres especiais legítimos
  await expect(
    ServiceCareer.editCareer("c1", ["#004D98", "#A50044"], undefined, "   "),
  ).rejects.toThrow();

  await ServiceCareer.editCareer(
    "c1",
    ["#004D98", "#A50044"],
    undefined,
    "1. FC Köln — München",
    "Gonçalo O'Brien",
  );
  const savedCareer = (await read(careerPath("c1"))) as
    | { clubName: string; managerName: string }
    | undefined;
  expect(savedCareer?.clubName).toBe("1. FC Köln — München");
  expect(savedCareer?.managerName).toBe("Gonçalo O'Brien");

  // 2. Base: sanitiza XSS em annotations e bloqueia potencial invertido
  await expect(
    AcademyService.addPlayerToAcademy("c1", "s1", {
      name: "Jovem Promessa",
      nationality: "ESP",
      sector: "Ataque",
      position: "PD",
      overall: 70,
      potential: "95-80",
      height: 178,
      weight: 70,
      age: 16,
      arrivalDate: "10/07/2024",
      annotations: "",
    }),
  ).rejects.toThrow();

  await AcademyService.addPlayerToAcademy("c1", "s1", {
    name: "Łukasz Ødegaard-Silva",
    nationality: "NOR",
    sector: "Meia",
    position: "MEI",
    overall: 72,
    potential: "84-94",
    height: 180,
    weight: 72,
    age: 17,
    arrivalDate: "10/07/2024",
    annotations: '<b>Ótimo passe &amp; visão 🚀</b><script>alert("xss")</script>',
  });

  const academyDocs = await list<{
    name: string;
    annotations?: string;
  }>(`${seasonPath("s1")}/academyPlayers`);
  expect(academyDocs).toHaveLength(1);
  expect(academyDocs[0].name).toBe("Łukasz Ødegaard-Silva");
  expect(academyDocs[0].annotations).toContain("<b>Ótimo passe &amp; visão 🚀</b>");
  expect(academyDocs[0].annotations).not.toContain("<script");

  // 3. Partida: aceita minutesPlayed 999 (3 dígitos) e rejeita 1000 (4 dígitos)
  await expect(
    ServiceMatches.addMatchToSeason("c1", "s1", {
      matchesId: "m-invalid",
      homeTeam: "FC Barcelona",
      awayTeam: "Real Madrid",
      date: "15/08",
      league: "LaLiga",
      status: "SCHEDULED",
      result: "?",
      playerStats: [{ playerId: "p1", minutesPlayed: 1000 } as never],
    }),
  ).rejects.toThrow();

  await ServiceMatches.addMatchToSeason("c1", "s1", {
    matchesId: "m-valid",
    homeTeam: "FC Barcelona",
    awayTeam: "Real Madrid",
    date: "15/08",
    league: "LaLiga",
    status: "SCHEDULED",
    result: "?",
    playerStats: [{ playerId: "p1", minutesPlayed: 999, rating: 9.25 } as never],
  });
  const savedMatch = (await read(`${seasonPath("s1")}/matches/m-valid`)) as
    | { playerStats?: Array<{ minutesPlayed?: number; rating?: number }> }
    | undefined;
  expect(savedMatch?.playerStats?.[0]?.minutesPlayed).toBe(999);
  expect(savedMatch?.playerStats?.[0]?.rating).toBe(9.25);

  // 4. Financeiro: rejeita valor <= 0 e persiste categoria acentuada intacta
  await expect(
    ServiceFinance.addEntry("c1", "s1", {
      type: "revenue",
      category: "Premiação",
      amount: 0,
      isAutomatic: false,
      source: "manual",
    }),
  ).rejects.toThrow();

  const savedEntry = await ServiceFinance.addEntry("c1", "s1", {
    type: "revenue",
    category: "Premiação & Bônus",
    amount: 2500000,
    isAutomatic: false,
    source: "manual",
  });
  expect(savedEntry.category).toBe("Premiação & Bônus");
  expect(savedEntry.amount).toBe(2500000);
});

it("valida PlayersCrudService, ServiceMatches (details/subcollection/update) e AcademyService (tournaments/promote) no Firestore Emulator", async () => {
  const { PlayersCrudService } = await import(
    "../../src/common/services/ServicePlayers/PlayersCrudService"
  );

  await seedCareer(
    career({
      id: "c1",
      clubName: "FC Barcelona",
      managerName: "Hansi Flick",
      clubData: [season({ id: "s1", seasonNumber: 1 })],
    }),
  );

  // 1. PlayersCrudService: rejeita overall > 99 e persiste jogador válido com acentos
  await expect(
    PlayersCrudService.addPlayerToSeason("c1", "s1", {
      name: "Gonçalo Inácio",
      nation: "POR",
      sector: "Defesa",
      position: "ZAG",
      overall: 105,
      potential: 90,
      age: 22,
      birthDate: "25/08/2001",
      shirtNumber: "25",
      height: "185",
      weight: "80",
      captain: false,
      buy: false,
      sell: false,
      contract: [],
      statsLeagues: [],
      ballonDor: 0,
    }),
  ).rejects.toThrow();

  const createdPlayer = await PlayersCrudService.addPlayerToSeason("c1", "s1", {
    name: "Gonçalo Inácio",
    nation: "POR",
    sector: "Defesa",
    position: "ZAG",
    overall: 84,
    potential: 89,
    age: 22,
    birthDate: "25/08/2001",
    shirtNumber: "25",
    height: "185",
    weight: "80",
    captain: false,
    buy: false,
    sell: false,
    contract: [],
    statsLeagues: [],
    ballonDor: 0,
  });
  expect(createdPlayer.name).toBe("Gonçalo Inácio");

  await expect(
    PlayersCrudService.editPlayerInSeason("c1", "s1", createdPlayer.id, {
      shirtNumber: "100",
    }),
  ).rejects.toThrow();

  await PlayersCrudService.editPlayerInSeason("c1", "s1", createdPlayer.id, {
    overall: 85,
  });

  // 2. ServiceMatches: savePlayerStatsToSubcollection e updateMatchInSeason validam minutesPlayed (999 OK, 1000 rejeitado)
  await ServiceMatches.addMatchToSeason("c1", "s1", {
    matchesId: "m-sub",
    homeTeam: "FC Barcelona",
    awayTeam: "Atlético de Madrid",
    date: "20/08",
    league: "LaLiga",
    status: "SCHEDULED",
    result: "?",
  });

  await expect(
    ServiceMatches.savePlayerStatsToSubcollection("c1", "s1", "m-sub", [
      { playerId: createdPlayer.id, minutesPlayed: 1000 } as never,
    ]),
  ).rejects.toThrow();

  await ServiceMatches.savePlayerStatsToSubcollection("c1", "s1", "m-sub", [
    { playerId: createdPlayer.id, minutesPlayed: 999, rating: 8.75 } as never,
  ]);

  await expect(
    ServiceMatches.updateMatchInSeason("c1", "s1", {
      matchesId: "m-sub",
      homeTeam: "FC Barcelona",
      awayTeam: "Atlético de Madrid",
      date: "20/08",
      league: "LaLiga",
      status: "SCHEDULED",
      result: "?",
      playerStats: [{ playerId: createdPlayer.id, minutesPlayed: 1000 } as never],
    }),
  ).rejects.toThrow();

  // 3. AcademyService: torneios e promoção validam datas e placares
  await expect(
    AcademyService.addTournamentToAcademy("c1", "s1", {
      name: "Copinha",
      date: "31/02",
      totalMatches: 1,
      tournamentResult: "",
      isChampion: false,
      matches: [],
    }),
  ).rejects.toThrow();

  await AcademyService.addTournamentToAcademy("c1", "s1", {
    name: "Copinha",
    date: "15/01",
    totalMatches: 1,
    tournamentResult: "",
    isChampion: false,
    matches: [
      {
        id: "am1",
        date: "15/01",
        opponentTeam: "Real Madrid Castilla",
        userGoals: 2,
        opponentGoals: 1,
        result: "WIN",
        lineup: [],
      },
    ],
  });

  const academyP = {
    id: "ac-promo-1",
    name: "Marc Bernal",
    nationality: "ESP",
    sector: "Meia",
    position: "VOL",
    overall: 74,
    potential: "84-92",
    height: 190,
    weight: 78,
    age: 17,
    arrivalDate: "01/07/2024",
    annotations: "",
    status: "academy" as const,
    evolutionHistory: [],
  };

  await expect(
    AcademyService.promotePlayerToProfessional("c1" as never, "s1", academyP, "31/02"),
  ).rejects.toThrow();

  const currentCareerDoc = (await read(careerPath("c1"))) as never;
  const promoted = await AcademyService.promotePlayerToProfessional(
    currentCareerDoc,
    "s1",
    academyP,
    "15/08/2024",
  );
  expect(promoted.professional.name).toBe("Marc Bernal");
});

it("valida ServiceMatches.updateMatchDetailsInSeason e AcademyService.updateTournamentAcademy no Firestore Emulator", async () => {
  await seedCareer(
    career({
      id: "c1",
      clubName: "FC Barcelona",
      managerName: "Hansi Flick",
      clubData: [season({ id: "s1", seasonNumber: 1 })],
    }),
  );

  // 1. ServiceMatches.updateMatchDetailsInSeason
  const baseMatch = {
    matchesId: "m-det",
    homeTeam: "FC Barcelona",
    awayTeam: "Real Madrid",
    date: "22/08",
    league: "LaLiga",
    status: "SCHEDULED" as const,
    result: "?" as const,
  };
  await ServiceMatches.addMatchToSeason("c1", "s1", baseMatch);

  const careerDoc = (await read(careerPath("c1"))) as never;
  const seasonDoc = season({
    id: "s1",
    seasonNumber: 1,
    matches: [baseMatch],
    table: [],
  });

  const validUpdatedMatch = {
    ...baseMatch,
    status: "FINISHED" as const,
    homeScore: 2,
    awayScore: 1,
    result: "V" as const,
    playerStats: [{ playerId: "p1", minutesPlayed: 90, rating: 8.5 } as never],
  };

  await ServiceMatches.updateMatchDetailsInSeason(
    careerDoc,
    seasonDoc,
    baseMatch,
    validUpdatedMatch,
  );

  const afterValidMatch = (await read(`${seasonPath("s1")}/matches/m-det`)) as
    | { homeScore?: number; awayScore?: number }
    | undefined;
  expect(afterValidMatch?.homeScore).toBe(2);
  expect(afterValidMatch?.awayScore).toBe(1);

  await expect(
    ServiceMatches.updateMatchDetailsInSeason(
      careerDoc,
      seasonDoc,
      validUpdatedMatch,
      {
        ...validUpdatedMatch,
        homeScore: 9,
        playerStats: [{ playerId: "p1", minutesPlayed: 1000 } as never],
      },
    ),
  ).rejects.toThrow();

  const afterInvalidMatch = (await read(`${seasonPath("s1")}/matches/m-det`)) as
    | { homeScore?: number; awayScore?: number }
    | undefined;
  expect(afterInvalidMatch?.homeScore).toBe(2);
  expect(afterInvalidMatch?.awayScore).toBe(1);

  // 2. AcademyService.updateTournamentAcademy
  await AcademyService.addTournamentToAcademy("c1", "s1", {
    name: "Copinha",
    date: "15/01",
    totalMatches: 1,
    tournamentResult: "",
    isChampion: false,
    matches: [],
  });

  const tournaments = await list<{
    id: string;
    name: string;
    date: string;
    totalMatches: number;
    tournamentResult: string;
    isChampion: boolean;
    matches: never[];
  }>(`${seasonPath("s1")}/academyTournaments`);
  expect(tournaments).toHaveLength(1);
  const createdTournament = tournaments[0];

  await AcademyService.updateTournamentMetadataAcademy(
    "c1",
    "s1",
    createdTournament.id,
    { date: "20/01" },
  );

  const afterValidTournament = (await read(
    `${seasonPath("s1")}/academyTournaments/${createdTournament.id}`,
  )) as { name?: string; date?: string } | undefined;
  expect(afterValidTournament?.name).toBe("Copinha");
  expect(afterValidTournament?.date).toBe("20/01");

  await expect(
    AcademyService.updateTournamentMetadataAcademy(
      "c1",
      "s1",
      createdTournament.id,
      { date: "31/02" },
    ),
  ).rejects.toThrow();

  const afterInvalidTournament = (await read(
    `${seasonPath("s1")}/academyTournaments/${createdTournament.id}`,
  )) as { name?: string; date?: string } | undefined;
  expect(afterInvalidTournament?.date).toBe("20/01");
  expect(afterInvalidTournament?.name).toBe("Copinha");
});

it("sanitiza annotations na promoção sem mutar objeto congelado e valida MatchForm.status no Firestore Emulator", async () => {
  await seedCareer(
    career({
      id: "c1",
      clubName: "FC Barcelona",
      managerName: "Hansi Flick",
      clubData: [season({ id: "s1", seasonNumber: 1 })],
    }),
  );

  // 1. Promoção com objeto congelado e annotations com XSS
  const dirtyAnnotations =
    '<b>Craque áéíóú</b><script>alert("xss")</script><img src=x onerror=alert(1)>';
  const frozenAcademyPlayer = Object.freeze({
    id: "ac-xss-1",
    name: "Pau Cubarsí",
    nationality: "ESP",
    sector: "Defesa",
    position: "ZAG",
    overall: 76,
    potential: "86-94",
    height: 184,
    weight: 75,
    age: 17,
    arrivalDate: "01/07/2024",
    annotations: dirtyAnnotations,
    status: "academy" as const,
    evolutionHistory: [],
  });

  const careerDoc = (await read(careerPath("c1"))) as never;
  const result = await AcademyService.promotePlayerToProfessional(
    careerDoc,
    "s1",
    frozenAcademyPlayer,
    "15/08/2024",
  );

  // Objeto original congelado permanece intacto
  expect(frozenAcademyPlayer.annotations).toBe(dirtyAnnotations);

  // Ambos os documentos persistidos no Emulator estão sanitizados
  const savedAcademyDoc = (await read(
    `${seasonPath("s1")}/academyPlayers/ac-xss-1`,
  )) as { annotations?: string } | undefined;
  expect(savedAcademyDoc?.annotations).toBe("<b>Craque áéíóú</b>");

  const savedProDoc = (await read(
    `${seasonPath("s1")}/players/${result.professional.id}`,
  )) as { academyData?: { annotations?: string } } | undefined;
  expect(savedProDoc?.academyData?.annotations).toBe("<b>Craque áéíóú</b>");

  // 2. Validação de MatchForm.status em addTournamentToAcademy e updateTournamentAcademy
  await expect(
    AcademyService.addTournamentToAcademy("c1", "s1", {
      name: "Copinha",
      date: "15/01",
      totalMatches: 1,
      tournamentResult: "",
      isChampion: false,
      matches: [
        {
          id: "am-bad",
          date: "15/01",
          opponentTeam: "Rival FC",
          status: "Fase Inventada",
          userGoals: 1,
          opponentGoals: 0,
          result: "WIN",
          lineup: [],
        },
      ],
    }),
  ).rejects.toThrow();

  await AcademyService.addTournamentToAcademy("c1", "s1", {
    name: "Copinha",
    date: "15/01",
    totalMatches: 1,
    tournamentResult: "",
    isChampion: false,
    matches: [
      {
        id: "am-ok",
        date: "15/01",
        opponentTeam: "Rival FC",
        status: "Quartas de Final",
        userGoals: 1,
        opponentGoals: 0,
        result: "WIN",
        lineup: [],
      },
    ],
  });

  const tournaments = await list<{
    id: string;
    name: string;
    date: string;
    totalMatches: number;
    tournamentResult: string;
    isChampion: boolean;
    matches: Array<{
      id: string;
      date: string;
      opponentTeam: string;
      status?: string;
      userGoals: number;
      opponentGoals: number;
      result: string;
      lineup: never[];
    }>;
  }>(`${seasonPath("s1")}/academyTournaments`);
  expect(tournaments).toHaveLength(1);
  const createdT = tournaments[0];
  expect(createdT.matches[0].status).toBe("Quartas de Final");

  await expect(
    AcademyService.updateTournamentMatchAcademy("c1", "s1", createdT.id, {
      ...createdT.matches[0],
      status: "Oitavas Inválida",
    }),
  ).rejects.toThrow();

  const afterInvalidStatus = (await read(
    `${seasonPath("s1")}/academyTournaments/${createdT.id}`,
  )) as { matches?: Array<{ status?: string }> } | undefined;
  expect(afterInvalidStatus?.matches?.[0]?.status).toBe("Quartas de Final");

  await AcademyService.updateTournamentMatchAcademy("c1", "s1", createdT.id, {
    ...createdT.matches[0],
    status: "Final",
  });

  const afterValidStatus = (await read(
    `${seasonPath("s1")}/academyTournaments/${createdT.id}`,
  )) as { matches?: Array<{ status?: string }> } | undefined;
  expect(afterValidStatus?.matches?.[0]?.status).toBe("Final");
});

it("remove documentos com %20 no ID durante resetData e preserva fases históricas em MatchForm.status", async () => {
  await seedCareer(
    career({
      id: "c1",
      clubName: "FC Barcelona",
      managerName: "Hansi Flick",
      clubData: [season({ id: "s1", seasonNumber: 1 })],
    }),
  );

  // 1. Documento com %20 no ID (como team-fc%20barcelona) deve ser removido pelo resetData
  const encodedDocPath = `${seasonPath("s1")}/table/team-fc%20barcelona`;
  await put(encodedDocPath, { id: "team-fc%20barcelona", name: "FC Barcelona", played: 1 });
  expect(await read(encodedDocPath)).toBeDefined();

  await resetData();
  expect(await read(encodedDocPath)).toBeUndefined();

  // 2. Compatibilidade histórica de MatchForm.status
  await seedCareer(
    career({
      id: "c1",
      clubName: "FC Barcelona",
      managerName: "Hansi Flick",
      clubData: [season({ id: "s1", seasonNumber: 1 })],
    }),
  );

  const legacyTournamentId = "t-legacy-phases";
  const legacyTournament = {
    id: legacyTournamentId,
    name: "Copinha Histórica",
    date: "15/01/2025",
    totalMatches: 2,
    tournamentResult: "Em andamento",
    isChampion: false,
    matches: [
      {
        id: "am-legacy-custom",
        date: "15/01/2025",
        opponentTeam: "Rival FC",
        status: "Fase de Grupos",
        userGoals: 2,
        opponentGoals: 1,
        result: "WIN" as const,
        lineup: [],
      },
      {
        id: "am-legacy-no-status",
        date: "16/01/2025",
        opponentTeam: "Real Madrid",
        userGoals: 1,
        opponentGoals: 1,
        result: "DRAW" as const,
        lineup: [],
      },
    ],
  };
  await put(
    `${seasonPath("s1")}/academyTournaments/${legacyTournamentId}`,
    legacyTournament,
  );

  // 2a. Atualizar outro campo preserva fase histórica personalizada e partida sem status
  await AcademyService.updateTournamentMetadataAcademy(
    "c1",
    "s1",
    legacyTournamentId,
    { name: "Copinha Histórica Atualizada" },
  );
  const afterPreserved = (await read(
    `${seasonPath("s1")}/academyTournaments/${legacyTournamentId}`,
  )) as typeof legacyTournament | undefined;
  expect(afterPreserved?.name).toBe("Copinha Histórica Atualizada");
  expect(afterPreserved?.matches[0]?.status).toBe("Fase de Grupos");
  expect(afterPreserved?.matches[1]?.status).toBeUndefined();

  // 2b. Tentar alterar fase histórica personalizada para outro valor arbitrário deve falhar
  await expect(
    AcademyService.updateTournamentMatchAcademy("c1", "s1", legacyTournamentId, {
      ...legacyTournament.matches[0],
      status: "Fase Arbitrária",
    }),
  ).rejects.toThrow();

  // 2c. Adicionar nova partida com fase arbitrária em torneio existente deve falhar
  await expect(
    AcademyService.addTournamentMatchAcademy("c1", "s1", legacyTournamentId, {
      id: "am-new-bad",
      date: "17/01/2025",
      opponentTeam: "Valencia CF",
      status: "Fase Inventada",
      userGoals: 0,
      opponentGoals: 0,
      result: "SCHEDULED" as const,
      lineup: [],
    }),
  ).rejects.toThrow();

  // 2d. Documento permanece inalterado após tentativas inválidas
  const afterRejections = (await read(
    `${seasonPath("s1")}/academyTournaments/${legacyTournamentId}`,
  )) as typeof legacyTournament | undefined;
  expect(afterRejections?.matches).toHaveLength(2);
  expect(afterRejections?.matches[0]?.status).toBe("Fase de Grupos");
});

const seedConcurrentTournament = async (tId = "t-concurrent") => {
  await seedCareer(
    career({
      id: "c1",
      clubName: "FC Barcelona",
      managerName: "Hansi Flick",
      clubData: [season({ id: "s1", seasonNumber: 1 })],
    }),
  );

  await put(`${seasonPath("s1")}/academyTournaments/${tId}`, {
    id: tId,
    name: "Copinha Concorrente",
    date: "10/01/2025",
    totalMatches: 2,
    tournamentResult: "Em andamento",
    isChampion: false,
    matches: [
      {
        id: "m1",
        date: "10/01/2025",
        opponentTeam: "Rival A",
        status: "Quartas de Final",
        userGoals: 0,
        opponentGoals: 0,
        result: "SCHEDULED",
        lineup: [],
      },
      {
        id: "m2",
        date: "11/01/2025",
        opponentTeam: "Rival B",
        status: "Semifinal",
        userGoals: 0,
        opponentGoals: 0,
        result: "SCHEDULED",
        lineup: [],
      },
    ],
  });
  return tId;
};

it("preserva alterações concorrentes em duas atualizações de partidas distintas no Emulator", async () => {
  const tId = await seedConcurrentTournament();
  const gate = deferred();
  let reads = 0;
  boundary.hook = async (call) => {
    if (
      call.operation === "getDoc" &&
      call.path.endsWith(`/academyTournaments/${tId}`) &&
      call.phase === "after"
    ) {
      if (++reads === 2) gate.resolve();
      if (reads <= 2) await gate.promise;
    }
  };

  await Promise.all([
    AcademyService.updateTournamentMatchAcademy("c1", "s1", tId, {
      id: "m1",
      date: "10/01/2025",
      opponentTeam: "Rival A",
      status: "Quartas de Final",
      userGoals: 2,
      opponentGoals: 0,
      result: "FINISHED",
      lineup: [],
    }),
    AcademyService.updateTournamentMatchAcademy("c1", "s1", tId, {
      id: "m2",
      date: "11/01/2025",
      opponentTeam: "Rival B",
      status: "Semifinal",
      userGoals: 3,
      opponentGoals: 1,
      result: "FINISHED",
      lineup: [],
    }),
  ]);
  boundary.hook = undefined;
  expect(reads).toBeGreaterThanOrEqual(3);

  const afterTwoMatches = (await read(
    `${seasonPath("s1")}/academyTournaments/${tId}`,
  )) as {
    matches: Array<{ id: string; userGoals?: number }>;
    totalMatches: number;
  };
  expect(afterTwoMatches.matches.find((m) => m.id === "m1")?.userGoals).toBe(2);
  expect(afterTwoMatches.matches.find((m) => m.id === "m2")?.userGoals).toBe(3);
  expect(afterTwoMatches.totalMatches).toBe(2);
});

it("preserva partida adicionada concorrentemente durante atualização de metadados do torneio", async () => {
  const tId = await seedConcurrentTournament();
  const dateGate = deferred();
  const dateStarted = deferred();
  let dateIntercepted = false;
  boundary.hook = async (call) => {
    if (
      !dateIntercepted &&
      call.operation === "getDoc" &&
      call.path.endsWith(`/academyTournaments/${tId}`) &&
      call.phase === "after"
    ) {
      dateIntercepted = true;
      dateStarted.resolve();
      await dateGate.promise;
    }
  };

  const metadataPromise = AcademyService.updateTournamentMetadataAcademy(
    "c1",
    "s1",
    tId,
    { date: "25/01/2025" },
  );
  await dateStarted.promise;

  await AcademyService.addTournamentMatchAcademy("c1", "s1", tId, {
    id: "m3",
    date: "12/01/2025",
    opponentTeam: "Rival C",
    status: "Final",
    userGoals: 1,
    opponentGoals: 0,
    result: "FINISHED",
    lineup: [],
  });
  dateGate.resolve();
  await metadataPromise;
  boundary.hook = undefined;

  const afterDateAndM3 = (await read(
    `${seasonPath("s1")}/academyTournaments/${tId}`,
  )) as {
    date: string;
    matches: Array<{ id: string }>;
    totalMatches: number;
    isChampion: boolean;
    isFinished: boolean;
    tournamentResult: string;
  };
  expect(afterDateAndM3.date).toBe("25/01/2025");
  expect(afterDateAndM3.matches.map((m) => m.id)).toEqual(["m1", "m2", "m3"]);
  expect(afterDateAndM3.totalMatches).toBe(3);
  expect(afterDateAndM3.isChampion).toBe(true);
  expect(afterDateAndM3.isFinished).toBe(true);
  expect(afterDateAndM3.tournamentResult).toBe("Campeão");
});

it("preserva partida adicionada concorrentemente durante exclusão de outra partida e recalcula derivados", async () => {
  const tId = await seedConcurrentTournament();
  const delGate = deferred();
  const delStarted = deferred();
  let delIntercepted = false;
  boundary.hook = async (call) => {
    if (
      !delIntercepted &&
      call.operation === "getDoc" &&
      call.path.endsWith(`/academyTournaments/${tId}`) &&
      call.phase === "after"
    ) {
      delIntercepted = true;
      delStarted.resolve();
      await delGate.promise;
    }
  };

  const deletePromise = AcademyService.deleteTournamentMatchAcademy(
    "c1",
    "s1",
    tId,
    "m1",
  );
  await delStarted.promise;

  await AcademyService.addTournamentMatchAcademy("c1", "s1", tId, {
    id: "m4",
    date: "13/01/2025",
    opponentTeam: "Rival D",
    status: "Final",
    userGoals: 0,
    opponentGoals: 2,
    result: "FINISHED",
    lineup: [],
  });
  delGate.resolve();
  await deletePromise;
  boundary.hook = undefined;

  const afterDeleteAndM4 = (await read(
    `${seasonPath("s1")}/academyTournaments/${tId}`,
  )) as {
    matches: Array<{ id: string }>;
    totalMatches: number;
    isChampion: boolean;
    isFinished: boolean;
    tournamentResult: string;
  };
  expect(afterDeleteAndM4.matches.map((m) => m.id)).toEqual(["m2", "m4"]);
  expect(afterDeleteAndM4.totalMatches).toBe(2);
  expect(afterDeleteAndM4.isFinished).toBe(true);
  expect(afterDeleteAndM4.isChampion).toBe(false);
  expect(afterDeleteAndM4.tournamentResult).toBe("Vice-Campeão");
});

it("rejeita edição concorrente quando a mesma partida foi excluída primeiro sem ressuscitá-la", async () => {
  const tId = await seedConcurrentTournament();
  const editDelGate = deferred();
  const editStarted = deferred();
  let editReads = 0;
  boundary.hook = async (call) => {
    if (
      call.operation === "getDoc" &&
      call.path.endsWith(`/academyTournaments/${tId}`) &&
      call.phase === "after"
    ) {
      editReads++;
      if (editReads === 1) {
        editStarted.resolve();
        await editDelGate.promise;
      }
    }
  };

  const editM2Promise = AcademyService.updateTournamentMatchAcademy(
    "c1",
    "s1",
    tId,
    {
      id: "m2",
      date: "11/01/2025",
      opponentTeam: "Rival B",
      status: "Semifinal",
      userGoals: 5,
      opponentGoals: 0,
      result: "FINISHED",
      lineup: [],
    },
  );
  await editStarted.promise;

  await AcademyService.deleteTournamentMatchAcademy("c1", "s1", tId, "m2");
  editDelGate.resolve();
  await expect(editM2Promise).rejects.toThrow("Partida não encontrada");
  boundary.hook = undefined;
  expect(editReads).toBeGreaterThanOrEqual(3);

  const afterEditVsDelete = (await read(
    `${seasonPath("s1")}/academyTournaments/${tId}`,
  )) as { matches: Array<{ id: string }>; totalMatches: number };
  expect(afterEditVsDelete.matches.map((m) => m.id)).toEqual(["m1"]);
  expect(afterEditVsDelete.totalMatches).toBe(1);
});

it("rejeita criação concorrente duplicada com o mesmo ID de partida", async () => {
  const tId = await seedConcurrentTournament();
  const createGate = deferred();
  let createReads = 0;
  boundary.hook = async (call) => {
    if (
      call.operation === "getDoc" &&
      call.path.endsWith(`/academyTournaments/${tId}`) &&
      call.phase === "after"
    ) {
      if (++createReads === 2) createGate.resolve();
      if (createReads <= 2) await createGate.promise;
    }
  };

  const createResults = await Promise.allSettled([
    AcademyService.addTournamentMatchAcademy("c1", "s1", tId, {
      id: "m5",
      date: "14/01/2025",
      opponentTeam: "Rival E1",
      status: "Quartas de Final",
      userGoals: 1,
      opponentGoals: 0,
      result: "FINISHED",
      lineup: [],
    }),
    AcademyService.addTournamentMatchAcademy("c1", "s1", tId, {
      id: "m5",
      date: "14/01/2025",
      opponentTeam: "Rival E2",
      status: "Quartas de Final",
      userGoals: 2,
      opponentGoals: 0,
      result: "FINISHED",
      lineup: [],
    }),
  ]);
  boundary.hook = undefined;
  expect(createReads).toBeGreaterThanOrEqual(3);
  expect(createResults.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(createResults.filter((r) => r.status === "rejected")).toHaveLength(1);

  const afterDupCreate = (await read(
    `${seasonPath("s1")}/academyTournaments/${tId}`,
  )) as { matches: Array<{ id: string }> };
  expect(afterDupCreate.matches.filter((m) => m.id === "m5")).toHaveLength(1);
});

it("aplica last-writer-wins no nível da partida em duas edições simultâneas da mesma partida", async () => {
  const tId = await seedConcurrentTournament();
  const sameGate = deferred();
  let sameReads = 0;
  boundary.hook = async (call) => {
    if (
      call.operation === "getDoc" &&
      call.path.endsWith(`/academyTournaments/${tId}`) &&
      call.phase === "after"
    ) {
      if (++sameReads === 2) sameGate.resolve();
      if (sameReads <= 2) await sameGate.promise;
    }
  };

  await Promise.all([
    AcademyService.updateTournamentMatchAcademy("c1", "s1", tId, {
      id: "m1",
      date: "10/01/2025",
      opponentTeam: "Rival A",
      status: "Quartas de Final",
      userGoals: 4,
      opponentGoals: 1,
      result: "FINISHED",
      lineup: [],
    }),
    AcademyService.updateTournamentMatchAcademy("c1", "s1", tId, {
      id: "m1",
      date: "10/01/2025",
      opponentTeam: "Rival A",
      status: "Quartas de Final",
      userGoals: 7,
      opponentGoals: 2,
      result: "FINISHED",
      lineup: [],
    }),
  ]);
  boundary.hook = undefined;
  expect(sameReads).toBeGreaterThanOrEqual(3);

  const afterSameMatch = (await read(
    `${seasonPath("s1")}/academyTournaments/${tId}`,
  )) as { matches: Array<{ id: string; userGoals?: number }> };
  const m1After = afterSameMatch.matches.find((m) => m.id === "m1");
  expect([4, 7]).toContain(m1After?.userGoals);
});

it("mantém idempotência em duas exclusões simultâneas da mesma partida com conflito transacional", async () => {
  const tId = await seedConcurrentTournament();
  const dupDelGate = deferred();
  let dupDelReads = 0;
  boundary.hook = async (call) => {
    if (
      call.operation === "getDoc" &&
      call.path.endsWith(`/academyTournaments/${tId}`) &&
      call.phase === "after"
    ) {
      if (++dupDelReads === 2) dupDelGate.resolve();
      if (dupDelReads <= 2) await dupDelGate.promise;
    }
  };

  await Promise.all([
    AcademyService.deleteTournamentMatchAcademy("c1", "s1", tId, "m1"),
    AcademyService.deleteTournamentMatchAcademy("c1", "s1", tId, "m1"),
  ]);
  boundary.hook = undefined;
  expect(dupDelReads).toBeGreaterThanOrEqual(3);

  const afterDupDel = (await read(
    `${seasonPath("s1")}/academyTournaments/${tId}`,
  )) as { matches: Array<{ id: string }>; totalMatches: number };
  expect(afterDupDel.matches.find((m) => m.id === "m1")).toBeUndefined();
  expect(afterDupDel.totalMatches).toBe(1);
});

it("rejeita reutilização de ID de partida excluída com status histórico personalizado", async () => {
  await seedCareer(
    career({
      id: "c1",
      clubName: "FC Barcelona",
      managerName: "Hansi Flick",
      clubData: [season({ id: "s1", seasonNumber: 1 })],
    }),
  );

  await put(`${seasonPath("s1")}/academyTournaments/t-hist-reuse`, {
    id: "t-hist-reuse",
    name: "Copinha Reuso",
    date: "10/01/2025",
    totalMatches: 1,
    tournamentResult: "Em andamento",
    isChampion: false,
    matches: [
      {
        id: "m-hist",
        date: "10/01/2025",
        opponentTeam: "Rival Hist",
        status: "Fase de Grupos",
        userGoals: 1,
        opponentGoals: 0,
        result: "FINISHED",
        lineup: [],
      },
    ],
  });
  await AcademyService.deleteTournamentMatchAcademy(
    "c1",
    "s1",
    "t-hist-reuse",
    "m-hist",
  );
  await expect(
    AcademyService.addTournamentMatchAcademy("c1", "s1", "t-hist-reuse", {
      id: "m-hist",
      date: "10/01/2025",
      opponentTeam: "Rival Hist",
      status: "Fase de Grupos",
      userGoals: 2,
      opponentGoals: 0,
      result: "FINISHED",
      lineup: [],
    }),
  ).rejects.toThrow();

  const afterReuse = (await read(
    `${seasonPath("s1")}/academyTournaments/t-hist-reuse`,
  )) as { matches: Array<{ id: string }> };
  expect(afterReuse.matches).toHaveLength(0);
});

it("rejeita criação em torneio inexistente e edição de partida inexistente sem criar documentos", async () => {
  const tId = await seedConcurrentTournament();

  await expect(
    AcademyService.addTournamentMatchAcademy("c1", "s1", "t-missing", {
      id: "mx",
      date: "10/01/2025",
      opponentTeam: "Rival X",
      status: "Final",
      userGoals: 0,
      opponentGoals: 0,
      result: "SCHEDULED",
      lineup: [],
    }),
  ).rejects.toThrow("Torneio não encontrado");
  expect(
    await read(`${seasonPath("s1")}/academyTournaments/t-missing`),
  ).toBeUndefined();

  await expect(
    AcademyService.updateTournamentMatchAcademy("c1", "s1", tId, {
      id: "m-never-existed",
      date: "10/01/2025",
      opponentTeam: "Rival X",
      status: "Final",
      userGoals: 1,
      opponentGoals: 0,
      result: "FINISHED",
      lineup: [],
    }),
  ).rejects.toThrow("Partida não encontrada");
  const afterMissingEdit = (await read(
    `${seasonPath("s1")}/academyTournaments/${tId}`,
  )) as { matches: Array<{ id: string }> };
  expect(
    afterMissingEdit.matches.find((m) => m.id === "m-never-existed"),
  ).toBeUndefined();
});
