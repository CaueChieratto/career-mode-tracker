import { describe, expect, it } from "vitest";
import { buildNextSeasonPlayers } from "../common/services/ServiceSeasons/helpers/buildNextSeasonPlayers";
import { isLoanStartedMidSeason } from "../common/services/ServicePlayers/helpers/transferTimingHelpers";
import { player } from "./factories/domain";
import { Contract } from "../common/interfaces/playersInfo/contract";

describe("Transição de Empréstimos por Data de Saída/Chegada (Meio vs. Começo de Temporada)", () => {
  const euroCreatedAt = new Date(2024, 6, 1); // 01/07/2024
  const nonEuroCreatedAt = new Date(2025, 0, 1); // 01/01/2025

  describe("Helper isLoanStartedMidSeason", () => {
    it("identifica corretamente meio vs. começo de temporada no calendário Europeu", () => {
      const janExit: Contract = {
        buyValue: 0,
        sellValue: 0,
        fromClub: "",
        leftClub: "Girona FC",
        dataArrival: null,
        dataExit: "15/01/2025" as unknown as Date,
        isLoan: true,
        loanDuration: 1,
      };
      const augExit: Contract = {
        ...janExit,
        dataExit: "15/08/2024" as unknown as Date,
      };

      expect(
        isLoanStartedMidSeason(janExit, "exit", 1, euroCreatedAt, "ESP"),
      ).toBe(true);
      expect(
        isLoanStartedMidSeason(augExit, "exit", 1, euroCreatedAt, "ESP"),
      ).toBe(false);
    });

    it("identifica corretamente meio vs. começo de temporada no calendário Não-Europeu (BRA)", () => {
      const julExit: Contract = {
        buyValue: 0,
        sellValue: 0,
        fromClub: "",
        leftClub: "Flamengo",
        dataArrival: null,
        dataExit: "15/07/2025" as unknown as Date,
        isLoan: true,
        loanDuration: 1,
      };
      const janExit: Contract = {
        ...julExit,
        dataExit: "15/01/2025" as unknown as Date,
      };

      expect(
        isLoanStartedMidSeason(julExit, "exit", 1, nonEuroCreatedAt, "BRA"),
      ).toBe(true);
      expect(
        isLoanStartedMidSeason(janExit, "exit", 1, nonEuroCreatedAt, "BRA"),
      ).toBe(false);
    });
  });

  describe("Calendário Europeu (ESP) — Saída no Meio da Temporada (Janeiro)", () => {
    const createMidSeasonOutgoingLoan = (loanDuration: number) =>
      player({
        id: `p-euro-mid-${loanDuration}`,
        loan: true,
        incomingLoan: false,
        contract: [
          {
            buyValue: 0,
            sellValue: 0,
            fromClub: "",
            leftClub: "Girona FC",
            dataArrival: null,
            dataExit: new Date(2025, 0, 15),
            isLoan: true,
            loanDuration,
          },
        ],
      });

    it("Curto Prazo (0.6) saído no meio da temporada volta na próxima temporada (N -> N+1)", () => {
      const p = createMidSeasonOutgoingLoan(0.6);
      const [s2] = buildNextSeasonPlayers([p], new Date(2025, 6, 1), {
        seasonNumber: 2,
        previousSeasonNumber: 1,
        careerCreatedAt: euroCreatedAt,
        careerNation: "ESP",
      });

      expect(s2.loan).toBe(false);
      expect(s2.contract.some((c) => c.fromClub === "Girona FC")).toBe(true);
    });

    it("1 ano (1) saído no meio da temporada NÃO volta automático na virada N -> N+1 e passa para 0.6", () => {
      const p = createMidSeasonOutgoingLoan(1);
      const [s2] = buildNextSeasonPlayers([p], new Date(2025, 6, 1), {
        seasonNumber: 2,
        previousSeasonNumber: 1,
        careerCreatedAt: euroCreatedAt,
        careerNation: "ESP",
      });

      expect(s2.loan).toBe(true);
      expect(s2.contract[0].loanDuration).toBe(0.6);

      // Se não retornar manualmente na N+1, na virada N+1 -> N+2 retorna como fallback
      const [s3] = buildNextSeasonPlayers([s2], new Date(2026, 6, 1), {
        seasonNumber: 3,
        previousSeasonNumber: 2,
        careerCreatedAt: euroCreatedAt,
        careerNation: "ESP",
      });
      expect(s3.loan).toBe(false);
    });

    it("2 anos (2) saído no meio da temporada passa para 1.6 na N+1 e para 0.6 na N+2", () => {
      const p = createMidSeasonOutgoingLoan(2);
      const [s2] = buildNextSeasonPlayers([p], new Date(2025, 6, 1), {
        seasonNumber: 2,
        previousSeasonNumber: 1,
        careerCreatedAt: euroCreatedAt,
        careerNation: "ESP",
      });

      expect(s2.loan).toBe(true);
      expect(s2.contract[0].loanDuration).toBe(1.6);

      const [s3] = buildNextSeasonPlayers([s2], new Date(2026, 6, 1), {
        seasonNumber: 3,
        previousSeasonNumber: 2,
        careerCreatedAt: euroCreatedAt,
        careerNation: "ESP",
      });

      expect(s3.loan).toBe(true);
      expect(s3.contract[0].loanDuration).toBe(0.6);
    });
  });

  describe("Calendário Não-Europeu (BRA) — Saída no Meio da Temporada (Julho)", () => {
    const createNonEuroMidSeasonLoan = (loanDuration: number) =>
      player({
        id: `p-bra-mid-${loanDuration}`,
        loan: true,
        incomingLoan: false,
        contract: [
          {
            buyValue: 0,
            sellValue: 0,
            fromClub: "",
            leftClub: "Botafogo",
            dataArrival: null,
            dataExit: new Date(2025, 6, 15),
            isLoan: true,
            loanDuration,
          },
        ],
      });

    it("Curto Prazo (0.6) volta na N+1; 1 ano vira 0.6; 2 anos vira 1.6 -> 0.6", () => {
      const pShort = createNonEuroMidSeasonLoan(0.6);
      const [s2Short] = buildNextSeasonPlayers([pShort], new Date(2026, 0, 1), {
        seasonNumber: 2,
        previousSeasonNumber: 1,
        careerCreatedAt: nonEuroCreatedAt,
        careerNation: "BRA",
      });
      expect(s2Short.loan).toBe(false);

      const p1 = createNonEuroMidSeasonLoan(1);
      const [s2One] = buildNextSeasonPlayers([p1], new Date(2026, 0, 1), {
        seasonNumber: 2,
        previousSeasonNumber: 1,
        careerCreatedAt: nonEuroCreatedAt,
        careerNation: "BRA",
      });
      expect(s2One.loan).toBe(true);
      expect(s2One.contract[0].loanDuration).toBe(0.6);

      const p2 = createNonEuroMidSeasonLoan(2);
      const [s2Two] = buildNextSeasonPlayers([p2], new Date(2026, 0, 1), {
        seasonNumber: 2,
        previousSeasonNumber: 1,
        careerCreatedAt: nonEuroCreatedAt,
        careerNation: "BRA",
      });
      expect(s2Two.loan).toBe(true);
      expect(s2Two.contract[0].loanDuration).toBe(1.6);

      const [s3Two] = buildNextSeasonPlayers([s2Two], new Date(2027, 0, 1), {
        seasonNumber: 3,
        previousSeasonNumber: 2,
        careerCreatedAt: nonEuroCreatedAt,
        careerNation: "BRA",
      });
      expect(s3Two.loan).toBe(true);
      expect(s3Two.contract[0].loanDuration).toBe(0.6);
    });
  });

  describe("Saída no Começo da Temporada — Preserva Comportamento Atual", () => {
    it("1 ano em Agosto (ESP) volta na N+1; 2 anos vira 1 na N+1 e volta na N+2", () => {
      const p1 = player({
        id: "p-euro-start-1",
        loan: true,
        contract: [
          {
            buyValue: 0,
            sellValue: 0,
            fromClub: "",
            leftClub: "Sevilla",
            dataArrival: null,
            dataExit: new Date(2024, 7, 15),
            isLoan: true,
            loanDuration: 1,
          },
        ],
      });
      const [s2One] = buildNextSeasonPlayers([p1], new Date(2025, 6, 1), {
        seasonNumber: 2,
        previousSeasonNumber: 1,
        careerCreatedAt: euroCreatedAt,
        careerNation: "ESP",
      });
      expect(s2One.loan).toBe(false);

      const p2 = player({
        id: "p-euro-start-2",
        loan: true,
        contract: [
          {
            buyValue: 0,
            sellValue: 0,
            fromClub: "",
            leftClub: "Sevilla",
            dataArrival: null,
            dataExit: new Date(2024, 7, 15),
            isLoan: true,
            loanDuration: 2,
          },
        ],
      });
      const [s2Two] = buildNextSeasonPlayers([p2], new Date(2025, 6, 1), {
        seasonNumber: 2,
        previousSeasonNumber: 1,
        careerCreatedAt: euroCreatedAt,
        careerNation: "ESP",
      });
      expect(s2Two.loan).toBe(true);
      expect(s2Two.contract[0].loanDuration).toBe(1);

      const [s3Two] = buildNextSeasonPlayers([s2Two], new Date(2026, 6, 1), {
        seasonNumber: 3,
        previousSeasonNumber: 2,
        careerCreatedAt: euroCreatedAt,
        careerNation: "ESP",
      });
      expect(s3Two.loan).toBe(false);
    });
  });

  describe("Empréstimo de Chegada (incomingLoan) no Meio da Temporada", () => {
    it("1 ano chegado em Janeiro (ESP) permanece na N+1 com loanDuration 0.6 e contractTime 0.6", () => {
      const pIncoming = player({
        id: "p-inc-mid-1",
        incomingLoan: true,
        contractTime: 1,
        contract: [
          {
            buyValue: 0,
            sellValue: 0,
            fromClub: "Manchester City",
            leftClub: "",
            dataArrival: new Date(2025, 0, 15),
            dataExit: null,
            isLoan: true,
            loanDuration: 1,
          },
        ],
      });

      const [s2] = buildNextSeasonPlayers([pIncoming], new Date(2025, 6, 1), {
        seasonNumber: 2,
        previousSeasonNumber: 1,
        careerCreatedAt: euroCreatedAt,
        careerNation: "ESP",
      });

      expect(s2.incomingLoan).toBe(true);
      expect(s2.sell).toBe(false);
      expect(s2.contractTime).toBe(0.6);
      expect(s2.contract[0].loanDuration).toBe(0.6);
    });
  });
});
