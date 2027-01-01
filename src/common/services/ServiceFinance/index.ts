import { v4 as uuidv4 } from "uuid";
import { assertValidFinancialEntryInput } from "../../validators";
import { doc, getDoc, setDoc } from "firebase/firestore";
import { auth, db } from "../Firebase";
import { Career } from "../../interfaces/Career";
import { ClubData } from "../../interfaces/club/clubData";
import {
  FinancialEntry,
  FinancialTotals,
  SeasonFinancialReport,
} from "../../interfaces/finance";
import { sanitizeFirestoreData } from "../../utils/sanitizeFirestore";
import { reconcileSeasonFinancialEntries } from "./reconciliation";
import { ServiceProposals } from "../ServiceProposals";
import { TransferProposal } from "../../interfaces/proposals/transferProposal";

const getStorageKeyReport = (careerId: string, seasonId: string) =>
  `finance_report_${careerId}_${seasonId}`;

const getStorageKeyCategories = (careerId: string) =>
  `finance_categories_${careerId}`;

const getStorageKeyGroupCategories = (groupId: string) =>
  `finance_categories_group_${groupId}`;

const hydratedReportsSession = new Set<string>();
const deletedEntryIdsByReport = new Map<string, Set<string>>();
const reportMemoryCache = new Map<string, SeasonFinancialReport>();
const inFlightReportRequests = new Map<
  string,
  Promise<SeasonFinancialReport>
>();
const reportEpochs = new Map<string, number>();
let globalReportEpoch = 0;

const getReportEpoch = (careerId: string, seasonId: string) =>
  globalReportEpoch + (reportEpochs.get(`${careerId}:${seasonId}`) || 0);

const getSessionReportKey = (uid: string, careerId: string, seasonId: string) =>
  `${uid}:${careerId}:${seasonId}`;

const getReportKey = (careerId: string, seasonId: string) =>
  `${careerId}:${seasonId}`;

const getMemoryReportKey = (careerId: string, seasonId: string) => {
  const uid = auth.currentUser?.uid || "anon";
  return `${uid}:${careerId}:${seasonId}`;
};

const invalidateReportMemoryCache = (careerId: string, seasonId: string) => {
  const reportKey = `${careerId}:${seasonId}`;
  reportEpochs.set(reportKey, (reportEpochs.get(reportKey) || 0) + 1);
  const suffix = `:${careerId}:${seasonId}`;
  for (const key of Array.from(reportMemoryCache.keys())) {
    if (key.endsWith(suffix)) {
      reportMemoryCache.delete(key);
    }
  }
  for (const key of Array.from(inFlightReportRequests.keys())) {
    if (key.includes(suffix)) {
      inFlightReportRequests.delete(key);
    }
  }
};

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  mapper: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const workerCount = Math.min(limit, items.length);

  const workers = Array.from({ length: workerCount }, async () => {
    while (nextIndex < items.length) {
      const currentIndex = nextIndex++;
      results[currentIndex] = await mapper(items[currentIndex], currentIndex);
    }
  });

  await Promise.all(workers);
  return results;
}

const mergeEntriesById = (
  firestoreEntries: FinancialEntry[],
  localEntries: FinancialEntry[],
  deletedIds?: Set<string>,
): FinancialEntry[] => {
  const merged = new Map<string, FinancialEntry>();
  for (const entry of firestoreEntries) {
    if (entry?.id && !deletedIds?.has(entry.id)) {
      merged.set(entry.id, entry);
    }
  }
  for (const entry of localEntries) {
    if (entry?.id && !deletedIds?.has(entry.id)) {
      merged.set(entry.id, entry);
    }
  }
  return Array.from(merged.values());
};

const mergeUniqueCategories = (a: string[] = [], b: string[] = []): string[] => {
  const seen = new Set<string>();
  const merged: string[] = [];
  [...a, ...b].forEach((item) => {
    const trimmed = item?.trim();
    if (trimmed && !seen.has(trimmed.toLowerCase())) {
      seen.add(trimmed.toLowerCase());
      merged.push(trimmed);
    }
  });
  return merged;
};


const safeLocalStorage = {
  getItem: (key: string): string | null => {
    try {
      if (typeof window !== "undefined" && window.localStorage) {
        return window.localStorage.getItem(key);
      }
      if (typeof localStorage !== "undefined") {
        return localStorage.getItem(key);
      }
    } catch {
      // ignore
    }
    return null;
  },
  setItem: (key: string, value: string): void => {
    try {
      if (typeof window !== "undefined" && window.localStorage) {
        window.localStorage.setItem(key, value);
        return;
      }
      if (typeof localStorage !== "undefined") {
        localStorage.setItem(key, value);
      }
    } catch {
      // ignore
    }
  },
  removeItem: (key: string): void => {
    try {
      if (typeof window !== "undefined" && window.localStorage) {
        window.localStorage.removeItem(key);
        return;
      }
      if (typeof localStorage !== "undefined") {
        localStorage.removeItem(key);
      }
    } catch {
      // ignore
    }
  },
};

const notifyFinanceReportUpdated = (careerId: string, seasonId: string): void => {
  invalidateReportMemoryCache(careerId, seasonId);
  try {
    if (typeof window !== "undefined" && typeof CustomEvent !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("finance-report-updated", {
          detail: { careerId, seasonId },
        }),
      );
    }
  } catch {
    // ignore
  }
};

export const ServiceFinance = {
  clearMemoryCache(): void {
    globalReportEpoch += 1;
    reportEpochs.clear();
    reportMemoryCache.clear();
    inFlightReportRequests.clear();
    hydratedReportsSession.clear();
  },

  calculateTotals(entries: FinancialEntry[] = []): FinancialTotals {
    const totalRevenue = entries
      .filter((e) => e.type === "revenue")
      .reduce((sum, e) => sum + (e.amount || 0), 0);

    const totalExpense = entries
      .filter((e) => e.type === "expense")
      .reduce((sum, e) => sum + (e.amount || 0), 0);

    const netBalance = totalRevenue - totalExpense;
    const totalMovement = totalRevenue + totalExpense;

    const revenuePercentage =
      totalMovement > 0 ? (totalRevenue / totalMovement) * 100 : 0;
    const expensePercentage =
      totalMovement > 0 ? (totalExpense / totalMovement) * 100 : 0;

    return {
      totalRevenue,
      totalExpense,
      netBalance,
      totalMovement,
      revenuePercentage,
      expensePercentage,
    };
  },

  async getCustomCategories(
    careerId: string,
    groupId?: string | null,
  ): Promise<{ revenues: string[]; expenses: string[] }> {
    const defaultResult: { revenues: string[]; expenses: string[] } = {
      revenues: [],
      expenses: [],
    };
    if (!careerId) return defaultResult;

    let localCareer = defaultResult;
    try {
      const localData = safeLocalStorage.getItem(getStorageKeyCategories(careerId));
      if (localData) {
        const parsed = JSON.parse(localData);
        if (parsed && (parsed.revenues || parsed.expenses)) {
          localCareer = {
            revenues: parsed.revenues || [],
            expenses: parsed.expenses || [],
          };
        }
      }
    } catch {
      // Ignora erro no localStorage
    }

    let localGroup = defaultResult;
    if (groupId) {
      try {
        const groupData = safeLocalStorage.getItem(
          getStorageKeyGroupCategories(groupId),
        );
        if (groupData) {
          const parsed = JSON.parse(groupData);
          if (parsed && (parsed.revenues || parsed.expenses)) {
            localGroup = {
              revenues: parsed.revenues || [],
              expenses: parsed.expenses || [],
            };
          }
        }
      } catch {
        // Ignora erro no localStorage
      }
    }

    let mergedRevenues = mergeUniqueCategories(
      localCareer.revenues,
      localGroup.revenues,
    );
    let mergedExpenses = mergeUniqueCategories(
      localCareer.expenses,
      localGroup.expenses,
    );

    const user = auth.currentUser;
    if (!user) {
      return { revenues: mergedRevenues, expenses: mergedExpenses };
    }

    let firestoreCareer = defaultResult;
    try {
      const categoriesDocRef = doc(
        db,
        `users/${user.uid}/careers/${careerId}/finance/categories`,
      );
      const snapshot = await getDoc(categoriesDocRef);
      if (snapshot?.exists?.()) {
        const data = snapshot.data() as {
          revenues?: string[];
          expenses?: string[];
        };
        firestoreCareer = {
          revenues: data.revenues || [],
          expenses: data.expenses || [],
        };
        safeLocalStorage.setItem(
          getStorageKeyCategories(careerId),
          JSON.stringify(firestoreCareer),
        );
      }
    } catch {
      // Fallback silencioso
    }

    let firestoreGroup = defaultResult;
    if (groupId) {
      try {
        const groupRef = doc(db, `users/${user.uid}/careerGroups/${groupId}`);
        const groupSnap = await getDoc(groupRef);
        if (groupSnap?.exists?.()) {
          const groupData = groupSnap.data() as {
            financeCategories?: { revenues?: string[]; expenses?: string[] };
          };
          if (groupData.financeCategories) {
            firestoreGroup = {
              revenues: groupData.financeCategories.revenues || [],
              expenses: groupData.financeCategories.expenses || [],
            };
            safeLocalStorage.setItem(
              getStorageKeyGroupCategories(groupId),
              JSON.stringify(firestoreGroup),
            );
          }
        }
      } catch {
        // Fallback silencioso
      }
    }

    mergedRevenues = mergeUniqueCategories(
      mergedRevenues,
      mergeUniqueCategories(firestoreCareer.revenues, firestoreGroup.revenues),
    );
    mergedExpenses = mergeUniqueCategories(
      mergedExpenses,
      mergeUniqueCategories(firestoreCareer.expenses, firestoreGroup.expenses),
    );

    return { revenues: mergedRevenues, expenses: mergedExpenses };
  },

  async saveCustomCategory(
    careerId: string,
    type: "revenue" | "expense",
    category: string,
    notSeason?: boolean,
    groupId?: string | null,
  ): Promise<void> {
    if (notSeason) {
      throw new Error(
        "Mutações financeiras não são permitidas no modo somente leitura (Geral).",
      );
    }

    const trimmed = category.trim();
    if (!trimmed) return;

    const current = await this.getCustomCategories(careerId, groupId);
    const key = type === "revenue" ? "revenues" : "expenses";

    const updatedCareerCategories = {
      ...current,
      [key]: mergeUniqueCategories(current[key], [trimmed]),
    };

    safeLocalStorage.setItem(
      getStorageKeyCategories(careerId),
      JSON.stringify(updatedCareerCategories),
    );

    const user = auth.currentUser;
    if (user) {
      try {
        const categoriesDocRef = doc(
          db,
          `users/${user.uid}/careers/${careerId}/finance/categories`,
        );
        await setDoc(
          categoriesDocRef,
          sanitizeFirestoreData(updatedCareerCategories),
          {
            merge: true,
          },
        );
      } catch (error) {
        console.error(
          "Erro ao salvar categoria customizada no Firestore:",
          error,
        );
      }
    }

    if (groupId) {
      const updatedGroupCategories = {
        ...current,
        [key]: mergeUniqueCategories(current[key], [trimmed]),
      };

      safeLocalStorage.setItem(
        getStorageKeyGroupCategories(groupId),
        JSON.stringify(updatedGroupCategories),
      );

      if (user) {
        try {
          const groupRef = doc(db, `users/${user.uid}/careerGroups/${groupId}`);
          await setDoc(
            groupRef,
            sanitizeFirestoreData({
              financeCategories: updatedGroupCategories,
              updatedAt: Date.now(),
            }),
            { merge: true },
          );
        } catch (error) {
          console.error("Erro ao salvar categoria no grupo Firestore:", error);
        }
      }
    }
  },

  async getReportBySeason(
    careerId: string,
    seasonId: string,
    seasonNumber: number = 1,
    season?: ClubData,
    career?: Career | { createdAt?: Date | string | null; nation?: string | null },
  ): Promise<SeasonFinancialReport> {
    const fallbackReport: SeasonFinancialReport = {
      seasonId,
      seasonNumber,
      entries: [],
    };

    if (!careerId || !seasonId) return fallbackReport;

    const user = auth.currentUser;
    const memoryKey = getMemoryReportKey(careerId, seasonId);
    const sessionKey = user
      ? getSessionReportKey(user.uid, careerId, seasonId)
      : "";
    const hasSeasonPayload = Boolean(
      season && (Array.isArray(season.players) || Array.isArray(season.matches)),
    );
    const flightKey = `${memoryKey}:${hasSeasonPayload ? 1 : 0}`;

    const existingFlight = inFlightReportRequests.get(flightKey);
    if (existingFlight) {
      return existingFlight;
    }

    const startEpoch = getReportEpoch(careerId, seasonId);
    const run = async (): Promise<SeasonFinancialReport> => {
      let baseReport = fallbackReport;
      const cachedMemory = reportMemoryCache.get(memoryKey);

      if (cachedMemory) {
        baseReport = cachedMemory;
      } else {
        // Ler do localStorage apenas em miss do cache em memória
        try {
          const localData = safeLocalStorage.getItem(
            getStorageKeyReport(careerId, seasonId),
          );
          if (localData) {
            const parsed = JSON.parse(localData) as SeasonFinancialReport;
            if (parsed && Array.isArray(parsed.entries)) {
              baseReport = parsed;
            }
          }
        } catch {
          // Ignora erro
        }
      }

      const reportKey = getReportKey(careerId, seasonId);
      const deletedIds = deletedEntryIdsByReport.get(reportKey);
      const shouldFetchFirestore =
        Boolean(user) &&
        (baseReport.entries.length === 0 ||
          !hydratedReportsSession.has(sessionKey));

      if (user && shouldFetchFirestore) {
        try {
          const reportDocRef = doc(
            db,
            `users/${user.uid}/careers/${careerId}/seasons/${seasonId}/finance/report`,
          );
          const snapshot = await getDoc(reportDocRef);
          hydratedReportsSession.add(sessionKey);
          if (snapshot?.exists?.()) {
            const firestoreData = snapshot.data() as SeasonFinancialReport;
            if (firestoreData && Array.isArray(firestoreData.entries)) {
              const mergedEntries =
                baseReport.entries.length === 0
                  ? firestoreData.entries.filter(
                      (e) => e?.id && !deletedIds?.has(e.id),
                    )
                  : mergeEntriesById(
                      firestoreData.entries,
                      baseReport.entries,
                      deletedIds,
                    );
              baseReport = {
                ...firestoreData,
                ...baseReport,
                seasonId:
                  baseReport.seasonId || firestoreData.seasonId || seasonId,
                seasonNumber:
                  baseReport.seasonNumber ??
                  firestoreData.seasonNumber ??
                  seasonNumber,
                entries: mergedEntries,
              };
              if (startEpoch === getReportEpoch(careerId, seasonId)) {
                safeLocalStorage.setItem(
                  getStorageKeyReport(careerId, seasonId),
                  JSON.stringify(baseReport),
                );
              }
            }
          }
        } catch (error) {
          console.error(
            "Erro ao carregar relatório financeiro do Firestore:",
            error,
          );
        }
      }

      if (
        season?.financialReport?.entries &&
        season.financialReport.entries.length > 0
      ) {
        baseReport = {
          ...baseReport,
          entries: mergeEntriesById(
            season.financialReport.entries,
            baseReport.entries,
            deletedIds,
          ),
        };
      }

      // Se a temporada for fornecida com jogadores ou partidas, reconcilia deterministicamente
      if (
        season &&
        (Array.isArray(season.players) || Array.isArray(season.matches))
      ) {
        let seasonProposals: TransferProposal[] = [];
        const hasRenewalContracts = (season.players || []).some((p) =>
          (p.contract || []).some(
            (c) => Boolean(c.isRenewal || c.contractDetails?.isRenewal),
          ),
        );
        if (hasRenewalContracts && auth.currentUser) {
          try {
            seasonProposals =
              (await ServiceProposals.getProposalsBySeason(
                careerId,
                seasonId,
              )) || [];
          } catch {
            seasonProposals = [];
          }
        }
        const reconciledEntries = reconcileSeasonFinancialEntries(
          season,
          baseReport.entries || [],
          career,
          seasonProposals,
        );
        baseReport = {
          ...baseReport,
          entries: reconciledEntries,
        };
        if (startEpoch === getReportEpoch(careerId, seasonId)) {
          try {
            safeLocalStorage.setItem(
              getStorageKeyReport(careerId, seasonId),
              JSON.stringify(baseReport),
            );
          } catch {
            // Ignora erro
          }
        }
      }

      if (startEpoch === getReportEpoch(careerId, seasonId)) {
        reportMemoryCache.set(memoryKey, baseReport);
      }
      return baseReport;
    };

    const flightPromise = run().finally(() => {
      if (inFlightReportRequests.get(flightKey) === flightPromise) {
        inFlightReportRequests.delete(flightKey);
      }
    });
    inFlightReportRequests.set(flightKey, flightPromise);
    return flightPromise;
  },

  async getConsolidatedReport(career: Career): Promise<SeasonFinancialReport> {
    if (!career || !career.clubData || career.clubData.length === 0) {
      return {
        seasonId: "geral",
        seasonNumber: 0,
        entries: [],
      };
    }

    const FINANCE_CONCURRENCY = 4;
    const seasonEntriesList = await mapWithConcurrency(
      career.clubData,
      FINANCE_CONCURRENCY,
      async (season) => {
        const report = await this.getReportBySeason(
          career.id,
          season.id,
          season.seasonNumber,
          season,
          career,
        );
        return report?.entries || [];
      },
    );

    const allEntries: FinancialEntry[] = [];
    for (const entries of seasonEntriesList) {
      if (entries.length > 0) {
        allEntries.push(...entries);
      }
    }

    return {
      seasonId: "geral",
      seasonNumber: 0,
      entries: allEntries,
    };
  },

  async syncReconciledReport(
    careerId: string,
    seasonId: string,
    season: ClubData,
    notSeason?: boolean,
    career?: Career | { createdAt?: Date | string | null; nation?: string | null },
  ): Promise<SeasonFinancialReport> {
    if (notSeason || seasonId === "geral") {
      return {
        seasonId,
        seasonNumber: season?.seasonNumber || 1,
        entries: [],
      };
    }

    const currentReport = await this.getReportBySeason(
      careerId,
      seasonId,
      season.seasonNumber,
      season,
      career,
    );

    const reconciledEntries = reconcileSeasonFinancialEntries(
      season,
      currentReport.entries || [],
      career,
    );

    const updatedReport: SeasonFinancialReport = {
      ...currentReport,
      entries: reconciledEntries,
    };

    safeLocalStorage.setItem(
      getStorageKeyReport(careerId, seasonId),
      JSON.stringify(updatedReport),
    );

    const user = auth.currentUser;
    if (user) {
      try {
        const reportDocRef = doc(
          db,
          `users/${user.uid}/careers/${careerId}/seasons/${seasonId}/finance/report`,
        );
        await setDoc(reportDocRef, sanitizeFirestoreData(updatedReport), {
          merge: true,
        });
      } catch (error) {
        console.error("Erro ao sincronizar relatório financeiro:", error);
      }
    }

    notifyFinanceReportUpdated(careerId, seasonId);
    return updatedReport;
  },

  async addEntry(
    careerId: string,
    seasonId: string,
    entry: Omit<FinancialEntry, "id"> & { id?: string },
    notSeason?: boolean,
    groupId?: string | null,
  ): Promise<FinancialEntry> {
    if (notSeason || seasonId === "geral") {
      throw new Error(
        "Mutações financeiras não são permitidas no modo somente leitura (Geral).",
      );
    }
    assertValidFinancialEntryInput(entry);

    const currentReport = await this.getReportBySeason(careerId, seasonId);

    const description = entry.description?.trim();
    const newEntry: FinancialEntry = {
      id: entry.id || uuidv4(),
      type: entry.type,
      category: entry.category.trim(),
      amount: Math.round(Number(entry.amount) || 0),
      isAutomatic: Boolean(entry.isAutomatic),
      ...(entry.date ? { date: entry.date } : {}),
      ...(description ? { description } : {}),
      ...(entry.source ? { source: entry.source } : {}),
      ...(entry.sourceId ? { sourceId: entry.sourceId } : {}),
      ...(entry.transferDirection
        ? { transferDirection: entry.transferDirection }
        : {}),
      ...(entry.contractIndex !== undefined
        ? { contractIndex: entry.contractIndex }
        : {}),
      ...(entry.clauseType ? { clauseType: entry.clauseType } : {}),
      ...(entry.calculatedAmount !== undefined
        ? { calculatedAmount: entry.calculatedAmount }
        : {}),
      ...(entry.manualAdjustment !== undefined
        ? { manualAdjustment: entry.manualAdjustment }
        : {}),
      ...(entry.lastProcessedDate !== undefined
        ? { lastProcessedDate: entry.lastProcessedDate }
        : {}),
    };

    const existingIndex = currentReport.entries.findIndex(
      (e) => e.id === newEntry.id,
    );
    let updatedEntries: FinancialEntry[];
    if (existingIndex >= 0) {
      updatedEntries = [...currentReport.entries];
      updatedEntries[existingIndex] = newEntry;
    } else {
      updatedEntries = [...currentReport.entries, newEntry];
    }

    const updatedReport: SeasonFinancialReport = {
      ...currentReport,
      entries: updatedEntries,
    };

    safeLocalStorage.setItem(
      getStorageKeyReport(careerId, seasonId),
      JSON.stringify(updatedReport),
    );

    // Salvar categoria no escopo da carreira e do grupo (se houver)
    await this.saveCustomCategory(
      careerId,
      newEntry.type,
      newEntry.category,
      notSeason,
      groupId,
    );

    const user = auth.currentUser;
    if (user) {
      try {
        const reportDocRef = doc(
          db,
          `users/${user.uid}/careers/${careerId}/seasons/${seasonId}/finance/report`,
        );
        await setDoc(reportDocRef, sanitizeFirestoreData(updatedReport), {
          merge: true,
        });
      } catch (error) {
        console.error("Erro ao salvar lançamento no Firestore:", error);
      }
    }

    notifyFinanceReportUpdated(careerId, seasonId);

    return newEntry;
  },

  async updateEntry(
    careerId: string,
    seasonId: string,
    entryId: string,
    updatedData: Partial<Omit<FinancialEntry, "id">>,
    notSeason?: boolean,
    groupId?: string | null,
  ): Promise<FinancialEntry> {
    if (notSeason || seasonId === "geral") {
      throw new Error(
        "Mutações financeiras não são permitidas no modo somente leitura (Geral).",
      );
    }
    assertValidFinancialEntryInput(updatedData);

    const currentReport = await this.getReportBySeason(careerId, seasonId);
    const entryIndex = currentReport.entries.findIndex((e) => e.id === entryId);

    if (entryIndex === -1) {
      throw new Error("Lançamento financeiro não encontrado.");
    }

    const currentEntry = currentReport.entries[entryIndex];
    const isSalaryEntry =
      currentEntry.source === "salary" ||
      currentEntry.id.startsWith("salary_");

    if (
      !isSalaryEntry &&
      (currentEntry.isAutomatic ||
        currentEntry.source === "transfer" ||
        currentEntry.source === "clause")
    ) {
      throw new Error(
        "Lançamentos de transferências e cláusulas só podem ser editados em suas respectivas telas operacionais.",
      );
    }

    const baseCalculatedAmount =
      currentEntry.calculatedAmount !== undefined
        ? currentEntry.calculatedAmount
        : currentEntry.amount - (currentEntry.manualAdjustment || 0);
    const newTotalAmount = Math.round(
      Number(updatedData.amount ?? currentEntry.amount) || 0,
    );
    const newManualAdjustment = newTotalAmount - baseCalculatedAmount;

    const updatedEntry: FinancialEntry = isSalaryEntry
      ? {
          ...currentEntry,
          type: "expense",
          category: "Salários de atletas",
          amount: newTotalAmount,
          calculatedAmount: baseCalculatedAmount,
          manualAdjustment: newManualAdjustment,
          isAutomatic: true,
          source: "salary",
        }
      : {
          ...currentEntry,
          ...updatedData,
          amount: Math.round(
            Number(updatedData.amount ?? currentEntry.amount) || 0,
          ),
          category: (updatedData.category ?? currentEntry.category).trim(),
          type: updatedData.type ?? currentEntry.type,
          ...(updatedData.description !== undefined
            ? { description: updatedData.description?.trim() }
            : {}),
          ...(updatedData.date !== undefined ? { date: updatedData.date } : {}),
        };

    const updatedEntries = [...currentReport.entries];
    updatedEntries[entryIndex] = updatedEntry;

    const updatedReport: SeasonFinancialReport = {
      ...currentReport,
      entries: updatedEntries,
    };

    safeLocalStorage.setItem(
      getStorageKeyReport(careerId, seasonId),
      JSON.stringify(updatedReport),
    );

    if (updatedEntry.category) {
      await this.saveCustomCategory(
        careerId,
        updatedEntry.type,
        updatedEntry.category,
        notSeason,
        groupId,
      );
    }

    const user = auth.currentUser;
    if (user) {
      try {
        const reportDocRef = doc(
          db,
          `users/${user.uid}/careers/${careerId}/seasons/${seasonId}/finance/report`,
        );
        await setDoc(reportDocRef, sanitizeFirestoreData(updatedReport), {
          merge: true,
        });
      } catch (error) {
        console.error("Erro ao atualizar lançamento no Firestore:", error);
      }
    }

    notifyFinanceReportUpdated(careerId, seasonId);

    return updatedEntry;
  },

  async deleteEntry(
    careerId: string,
    seasonId: string,
    entryId: string,
    notSeason?: boolean,
  ): Promise<void> {
    if (notSeason || seasonId === "geral") {
      throw new Error(
        "Mutações financeiras não são permitidas no modo somente leitura (Geral).",
      );
    }

    const currentReport = await this.getReportBySeason(careerId, seasonId);
    const targetEntry = currentReport.entries.find((e) => e.id === entryId);

    if (
      targetEntry?.source === "salary" ||
      entryId.startsWith("salary_")
    ) {
      throw new Error(
        "A despesa automática de salários não pode ser excluída.",
      );
    }

    const updatedEntries = currentReport.entries.filter((e) => e.id !== entryId);

    const reportKey = getReportKey(careerId, seasonId);
    const deletedSet = deletedEntryIdsByReport.get(reportKey) || new Set<string>();
    deletedSet.add(entryId);
    deletedEntryIdsByReport.set(reportKey, deletedSet);

    if (updatedEntries.length === currentReport.entries.length) {
      return;
    }

    const updatedReport: SeasonFinancialReport = {
      ...currentReport,
      entries: updatedEntries,
    };

    safeLocalStorage.setItem(
      getStorageKeyReport(careerId, seasonId),
      JSON.stringify(updatedReport),
    );

    const user = auth.currentUser;
    if (user) {
      try {
        const reportDocRef = doc(
          db,
          `users/${user.uid}/careers/${careerId}/seasons/${seasonId}/finance/report`,
        );
        await setDoc(reportDocRef, sanitizeFirestoreData(updatedReport), {
          merge: true,
        });
      } catch (error) {
        console.error("Erro ao excluir lançamento no Firestore:", error);
      }
    }

    notifyFinanceReportUpdated(careerId, seasonId);
  },

  clearCache(): void {
    globalReportEpoch += 1;
    reportEpochs.clear();
    reportMemoryCache.clear();
    hydratedReportsSession.clear();
    deletedEntryIdsByReport.clear();
    inFlightReportRequests.clear();
  },
};
