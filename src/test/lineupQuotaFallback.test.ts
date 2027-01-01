import { describe, expect, it, vi, beforeEach } from "vitest";
import { ServiceLineup } from "../pages/Match/services/ServiceLineup";
import { PlayerMatchStat } from "../common/interfaces/PlayerMatchStat";
import { lineup, stat } from "./factories/domain";
import {
  isQuotaExceededActive,
  resetQuotaExceeded,
} from "../common/utils/firestoreRetry";

// Mock Firebase & Auth
vi.mock("../common/services/Firebase", () => ({
  db: {},
  auth: {
    currentUser: { uid: "user-123" },
  },
}));

const mockSetDoc = vi.fn().mockResolvedValue(undefined);
const mockDeleteDoc = vi.fn().mockResolvedValue(undefined);
const mockUpdateDoc = vi.fn().mockResolvedValue(undefined);
const mockBatchCommit = vi.fn().mockResolvedValue(undefined);
const mockBatchDelete = vi.fn();
const mockBatchSet = vi.fn();
const mockBatchUpdate = vi.fn();
const mockRunTransaction = vi.fn();

vi.mock("firebase/firestore", () => ({
  collection: vi.fn((_db, path) => ({ path })),
  doc: vi.fn((_db, path, id) => ({ path: id ? `${path}/${id}` : path, id })),
  deleteField: vi.fn(() => "__DELETE_FIELD__"),
  getDocsFromServer: vi.fn(),
  runTransaction: (...args: unknown[]) => mockRunTransaction(...args),
  setDoc: (...args: unknown[]) => mockSetDoc(...args),
  deleteDoc: (...args: unknown[]) => mockDeleteDoc(...args),
  updateDoc: (...args: unknown[]) => mockUpdateDoc(...args),
  writeBatch: vi.fn(() => ({
    delete: mockBatchDelete,
    set: mockBatchSet,
    update: mockBatchUpdate,
    commit: mockBatchCommit,
  })),
}));

vi.mock("../common/helpers/Setters", () => ({
  updateCareerFirestore: vi.fn().mockResolvedValue(undefined),
}));

describe("ServiceLineup persistência sem batchGet e fallback em caso de quota exceeded", () => {
  beforeEach(() => {
    resetQuotaExceeded();
    vi.clearAllMocks();
    mockBatchCommit.mockResolvedValue(undefined);
  });

  const testLineup = lineup();

  const testStats: PlayerMatchStat[] = [
    stat({ playerId: "g1", minutesPlayed: 90 }),
    stat({ playerId: "p1", minutesPlayed: 90 }),
    stat({ playerId: "p2", minutesPlayed: 0 }),
    stat({ playerId: "removed-1", minutesPlayed: 0 }),
  ];

  it("salva com writeBatch diretamente sem invocar runTransaction (evita batchGet 429)", async () => {
    const result = await ServiceLineup.saveLineupToMatch(
      "career-1",
      "season-1",
      "match-1",
      testLineup,
      testStats,
      ["removed-1"],
    );

    expect(result).toBeDefined();
    expect(mockRunTransaction).not.toHaveBeenCalled();
    expect(result.some((s) => s.playerId === "removed-1")).toBe(false);
    expect(result.some((s) => s.playerId === "p1")).toBe(true);
    expect(result.some((s) => s.playerId === "g1")).toBe(true);

    expect(mockBatchDelete).toHaveBeenCalledWith(
      expect.objectContaining({
        path: "playerStats/removed-1",
      }),
    );
    expect(mockBatchUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        path: "users/user-123/careers/career-1/seasons/season-1/matches/match-1",
      }),
      expect.objectContaining({
        lineup: testLineup,
        _playerStatsVersion: 1,
      }),
    );
    expect(mockBatchCommit).toHaveBeenCalledTimes(1);
  });

  it("escreve apenas o delta na subcoleção playerStats quando previousPlayerStats é informado", async () => {
    const previousStats: PlayerMatchStat[] = [
      stat({ playerId: "g1", minutesPlayed: 90 }),
      stat({ playerId: "p1", minutesPlayed: 90 }),
      stat({ playerId: "p2", minutesPlayed: 0 }),
      stat({ playerId: "removed-1", minutesPlayed: 0 }),
    ];

    const updatedStats: PlayerMatchStat[] = [
      stat({ playerId: "g1", minutesPlayed: 90 }),
      stat({ playerId: "p1", minutesPlayed: 90 }),
      stat({ playerId: "p2", minutesPlayed: 45 }),
    ];

    await ServiceLineup.saveLineupToMatch(
      "career-1",
      "season-1",
      "match-delta",
      testLineup,
      updatedStats,
      ["removed-1"],
      previousStats,
    );

    expect(mockBatchSet).toHaveBeenCalledTimes(1);
    expect(mockBatchSet).toHaveBeenCalledWith(
      expect.objectContaining({
        path: "playerStats/p2",
      }),
      expect.objectContaining({ playerId: "p2", minutesPlayed: 45 }),
      { merge: true },
    );
    expect(mockBatchDelete).toHaveBeenCalledTimes(1);
    expect(mockBatchCommit).toHaveBeenCalledTimes(1);
  });

  it("executa fallback via setDoc quando writeBatch.commit estoura quota (resource-exhausted / 429)", async () => {
    mockBatchCommit.mockRejectedValue({
      code: "resource-exhausted",
      message: "POST https://firestore.googleapis.com/... 429 (Too Many Requests)",
    });

    const result = await ServiceLineup.saveLineupToMatch(
      "career-1",
      "season-1",
      "match-batch-fail",
      testLineup,
      testStats,
      [],
    );

    expect(result).toBeDefined();
    expect(isQuotaExceededActive()).toBe(true);
    expect(mockSetDoc).toHaveBeenCalledWith(
      expect.objectContaining({
        path: "users/user-123/careers/career-1/seasons/season-1/matches/match-batch-fail",
      }),
      expect.objectContaining({
        lineup: testLineup,
        _playerStatsVersion: 1,
      }),
      { merge: true },
    );
  });

  it("repassa o erro caso NÃO seja relacionado a quota (ex: permission-denied)", async () => {
    const permError = { code: "permission-denied", message: "Missing permissions" };
    mockBatchCommit.mockRejectedValue(permError);

    await expect(
      ServiceLineup.saveLineupToMatch(
        "career-1",
        "season-1",
        "match-err",
        testLineup,
        testStats,
      ),
    ).rejects.toEqual(permError);

    expect(mockSetDoc).not.toHaveBeenCalled();
  });

  it("saveLineupTransactional preserva estatísticas autoritativas do servidor não presentes no snapshot local", async () => {
    const serverExtra = stat({ playerId: "p3", goals: 2, minutesPlayed: 90 });
    const mockTxUpdate = vi.fn();
    const mockTxSet = vi.fn();
    const mockTxDelete = vi.fn();
    const txLineup = {
      formation: "4-3-3",
      goalkeeper: { slotId: "gk", playerId: "g1", playerName: "G1" },
      lines: [
        { slotId: "s1", playerId: "p1", playerName: "P1" },
        { slotId: "s2", playerId: "p2", playerName: "P2" },
        { slotId: "s3", playerId: "p3", playerName: "P3" },
      ],
      bench: [],
    };

    mockRunTransaction.mockImplementationOnce(async (_db, callback) => {
      const tx = {
        get: vi.fn().mockResolvedValue({
          exists: () => true,
          data: () => ({
            playerStats: [
              stat({ playerId: "g1", minutesPlayed: 90 }),
              stat({ playerId: "p1", minutesPlayed: 90 }),
              serverExtra,
              stat({ playerId: "removed-1", minutesPlayed: 0 }),
            ],
          }),
        }),
        set: mockTxSet,
        update: mockTxUpdate,
        delete: mockTxDelete,
      };
      return callback(tx);
    });

    const result = await ServiceLineup.saveLineupTransactional(
      "career-1",
      "season-1",
      "match-tx",
      txLineup,
      [stat({ playerId: "g1", minutesPlayed: 90 }), stat({ playerId: "p1", minutesPlayed: 90 })],
      ["removed-1"],
    );

    expect(mockRunTransaction).toHaveBeenCalledTimes(1);
    expect(result.some((s) => s.playerId === "p3")).toBe(true);
    expect(result.some((s) => s.playerId === "removed-1")).toBe(false);
    expect(mockTxDelete).toHaveBeenCalledWith(
      expect.objectContaining({ path: "playerStats/removed-1" }),
    );
    expect(mockTxUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        path: "users/user-123/careers/career-1/seasons/season-1/matches/match-tx",
      }),
      expect.objectContaining({
        lineup: txLineup,
        _playerStatsVersion: 1,
      }),
    );
  });

  it("saveLineupTransactional aciona fallback direto quando quota estoura", async () => {
    mockRunTransaction.mockRejectedValueOnce({
      code: "resource-exhausted",
      message: "429 Too Many Requests",
    });

    const result = await ServiceLineup.saveLineupTransactional(
      "career-1",
      "season-1",
      "match-tx-quota",
      testLineup,
      testStats,
      ["removed-1"],
    );

    expect(isQuotaExceededActive()).toBe(true);
    expect(result.some((s) => s.playerId === "removed-1")).toBe(false);
    expect(mockSetDoc).toHaveBeenCalledWith(
      expect.objectContaining({
        path: "users/user-123/careers/career-1/seasons/season-1/matches/match-tx-quota",
      }),
      expect.objectContaining({
        lineup: testLineup,
        _playerStatsVersion: 1,
      }),
      { merge: true },
    );
  });
});
