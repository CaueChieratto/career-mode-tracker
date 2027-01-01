export type FirestoreOperation = "get" | "list" | "create" | "update" | "delete";

export interface FirestoreAuthorizationRuleSpec {
  id: string;
  pathPattern: string;
  buildPath: (uid: string, careerId?: string, seasonId?: string) => string;
  ownerAllowed: FirestoreOperation[];
  crossUserDenied: FirestoreOperation[];
  unauthenticatedDenied: FirestoreOperation[];
  seedData: Record<string, string | number | boolean | unknown[] | Record<string, unknown>>;
  updateData: Record<string, string | number | boolean | unknown[]>;
  notes: string;
}

export const FIRESTORE_AUTHORIZATION_MATRIX: FirestoreAuthorizationRuleSpec[] = [
  {
    id: "user-career-doc",
    pathPattern: "users/{uid}/careers/{careerId}",
    buildPath: (uid, careerId = "c-matrix") => `users/${uid}/careers/${careerId}`,
    ownerAllowed: ["get", "list", "create", "update", "delete"],
    crossUserDenied: ["get", "list", "create", "update", "delete"],
    unauthenticatedDenied: ["get", "list", "create", "update", "delete"],
    seedData: { id: "c-matrix", clubName: "FC Barcelona", managerName: "Hansi Flick", clubData: [] },
    updateData: { managerName: "Xavi Hernandez" },
    notes: "Em produção, delete total ocorre via Cloud Function deleteCareerRecursive; usuário comum nunca lê carreira de outro UID (nem do catálogo especial).",
  },
  {
    id: "career-finance-categories",
    pathPattern: "users/{uid}/careers/{careerId}/finance/categories",
    buildPath: (uid, careerId = "c-matrix") => `users/${uid}/careers/${careerId}/finance/categories`,
    ownerAllowed: ["get", "create", "update", "delete"],
    crossUserDenied: ["get", "list", "create", "update", "delete"],
    unauthenticatedDenied: ["get", "list", "create", "update", "delete"],
    seedData: { customCategories: ["Premiação"] },
    updateData: { customCategories: ["Bilheteria"] },
    notes: "Categorias customizadas de finanças da carreira pertencem estritamente ao proprietário.",
  },
  {
    id: "career-season-doc",
    pathPattern: "users/{uid}/careers/{careerId}/seasons/{seasonId}",
    buildPath: (uid, careerId = "c-matrix", seasonId = "s-matrix") =>
      `users/${uid}/careers/${careerId}/seasons/${seasonId}`,
    ownerAllowed: ["get", "list", "create", "update", "delete"],
    crossUserDenied: ["get", "list", "create", "update", "delete"],
    unauthenticatedDenied: ["get", "list", "create", "update", "delete"],
    seedData: { id: "s-matrix", seasonNumber: 1 },
    updateData: { seasonNumber: 2 },
    notes: "Subcoleção seasons de uma carreira isolada por uid.",
  },
  {
    id: "season-players",
    pathPattern: "users/{uid}/careers/{careerId}/seasons/{seasonId}/players/{playerId}",
    buildPath: (uid, careerId = "c-matrix", seasonId = "s-matrix") =>
      `users/${uid}/careers/${careerId}/seasons/${seasonId}/players/p-matrix`,
    ownerAllowed: ["get", "list", "create", "update", "delete"],
    crossUserDenied: ["get", "list", "create", "update", "delete"],
    unauthenticatedDenied: ["get", "list", "create", "update", "delete"],
    seedData: { id: "p-matrix", name: "Pedri", overall: 88 },
    updateData: { overall: 89 },
    notes: "Elenco da temporada isolado por uid.",
  },
  {
    id: "season-matches",
    pathPattern: "users/{uid}/careers/{careerId}/seasons/{seasonId}/matches/{matchId}",
    buildPath: (uid, careerId = "c-matrix", seasonId = "s-matrix") =>
      `users/${uid}/careers/${careerId}/seasons/${seasonId}/matches/m-matrix`,
    ownerAllowed: ["get", "list", "create", "update", "delete"],
    crossUserDenied: ["get", "list", "create", "update", "delete"],
    unauthenticatedDenied: ["get", "list", "create", "update", "delete"],
    seedData: { id: "m-matrix", homeClub: "FC Barcelona", awayClub: "Real Madrid" },
    updateData: { homeScore: 3 },
    notes: "Partidas da temporada isoladas por uid.",
  },
  {
    id: "match-player-stats",
    pathPattern: "users/{uid}/careers/{careerId}/seasons/{seasonId}/matches/{matchId}/playerStats/{playerId}",
    buildPath: (uid, careerId = "c-matrix", seasonId = "s-matrix") =>
      `users/${uid}/careers/${careerId}/seasons/${seasonId}/matches/m-matrix/playerStats/p-matrix`,
    ownerAllowed: ["get", "list", "create", "update", "delete"],
    crossUserDenied: ["get", "list", "create", "update", "delete"],
    unauthenticatedDenied: ["get", "list", "create", "update", "delete"],
    seedData: { id: "p-matrix", goals: 1, assists: 1 },
    updateData: { goals: 2 },
    notes: "Estatísticas por atleta na partida isoladas por uid.",
  },
  {
    id: "season-table",
    pathPattern: "users/{uid}/careers/{careerId}/seasons/{seasonId}/table/{teamId}",
    buildPath: (uid, careerId = "c-matrix", seasonId = "s-matrix") =>
      `users/${uid}/careers/${careerId}/seasons/${seasonId}/table/team-fc-barcelona`,
    ownerAllowed: ["get", "list", "create", "update", "delete"],
    crossUserDenied: ["get", "list", "create", "update", "delete"],
    unauthenticatedDenied: ["get", "list", "create", "update", "delete"],
    seedData: { id: "team-fc-barcelona", name: "FC Barcelona", points: 3 },
    updateData: { points: 6 },
    notes: "Tabela de classificação da temporada isolada por uid.",
  },
  {
    id: "season-academy-players",
    pathPattern: "users/{uid}/careers/{careerId}/seasons/{seasonId}/academyPlayers/{academyPlayerId}",
    buildPath: (uid, careerId = "c-matrix", seasonId = "s-matrix") =>
      `users/${uid}/careers/${careerId}/seasons/${seasonId}/academyPlayers/a-matrix`,
    ownerAllowed: ["get", "list", "create", "update", "delete"],
    crossUserDenied: ["get", "list", "create", "update", "delete"],
    unauthenticatedDenied: ["get", "list", "create", "update", "delete"],
    seedData: { id: "a-matrix", name: "Lamine Yamal", position: "PD" },
    updateData: { overall: 82 },
    notes: "Atletas da base isolados por uid.",
  },
  {
    id: "season-academy-tournaments",
    pathPattern: "users/{uid}/careers/{careerId}/seasons/{seasonId}/academyTournaments/{tournamentId}",
    buildPath: (uid, careerId = "c-matrix", seasonId = "s-matrix") =>
      `users/${uid}/careers/${careerId}/seasons/${seasonId}/academyTournaments/at-matrix`,
    ownerAllowed: ["get", "list", "create", "update", "delete"],
    crossUserDenied: ["get", "list", "create", "update", "delete"],
    unauthenticatedDenied: ["get", "list", "create", "update", "delete"],
    seedData: { id: "at-matrix", name: "Youth Cup", matches: [] },
    updateData: { totalMatches: 1 },
    notes: "Torneios da base isolados por uid.",
  },
  {
    id: "season-proposals",
    pathPattern: "users/{uid}/careers/{careerId}/seasons/{seasonId}/proposals/{proposalId}",
    buildPath: (uid, careerId = "c-matrix", seasonId = "s-matrix") =>
      `users/${uid}/careers/${careerId}/seasons/${seasonId}/proposals/pr-matrix`,
    ownerAllowed: ["get", "list", "create", "update", "delete"],
    crossUserDenied: ["get", "list", "create", "update", "delete"],
    unauthenticatedDenied: ["get", "list", "create", "update", "delete"],
    seedData: { id: "pr-matrix", status: "pending" },
    updateData: { status: "accepted" },
    notes: "Propostas e renovações da temporada isoladas por uid.",
  },
  {
    id: "season-finance-report",
    pathPattern: "users/{uid}/careers/{careerId}/seasons/{seasonId}/finance/report",
    buildPath: (uid, careerId = "c-matrix", seasonId = "s-matrix") =>
      `users/${uid}/careers/${careerId}/seasons/${seasonId}/finance/report`,
    ownerAllowed: ["get", "create", "update", "delete"],
    crossUserDenied: ["get", "list", "create", "update", "delete"],
    unauthenticatedDenied: ["get", "list", "create", "update", "delete"],
    seedData: { transferBalance: 50000000 },
    updateData: { transferBalance: 45000000 },
    notes: "Relatório financeiro consolidado da temporada isolado por uid.",
  },
  {
    id: "user-career-groups",
    pathPattern: "users/{uid}/careerGroups/{groupId}",
    buildPath: (uid) => `users/${uid}/careerGroups/g-matrix`,
    ownerAllowed: ["get", "list", "create", "update", "delete"],
    crossUserDenied: ["get", "list", "create", "update", "delete"],
    unauthenticatedDenied: ["get", "list", "create", "update", "delete"],
    seedData: { id: "g-matrix", name: "Carreiras Europa", careerIds: [] },
    updateData: { name: "Carreiras Espanha" },
    notes: "Grupos de carreiras pertencem exclusivamente ao proprietário.",
  },
];
