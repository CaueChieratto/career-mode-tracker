// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, cleanup, fireEvent } from "@testing-library/react";
import FormField from "../components/FormField";
import AcademyFormRenderer from "../pages/Academy/layouts/AcademyContent/components/AcademyFormRenderer";
import ReturnLoanConfirmModal from "../ui/modals/ReturnLoanConfirmModal";
import EditInfoClub from "../ui/modals/EditCareerModal/components/EditInfoClub";
import { getSquadFormFields } from "../layout/SectionView/features/ClubTabs/SquadTab/views/AddSquad_Player/constants/SquadFormFields";
import { getAddTransferPlayerStep1Fields } from "../layout/SectionView/features/ClubTabs/SquadTab/views/AddTransferPlayer/constants/transferFormFields";
import { getMatchFormFields } from "../layout/SectionView/features/ClubTabs/AllMatchesTab/views/AddMatches/constants/MatchFormFields";
import { buildProposalContractSection } from "../layout/SectionView/features/ClubTabs/FinanceTab/views/ProposalPlayerTerms/constants/buildProposalContractSection";
import { buildTransferSections, buildSaleClausesSections } from "../layout/SectionView/features/ClubTabs/SquadTab/views/TransferPlayer/constants/buildTransfersFormSections";
import { buildLoanSections } from "../layout/SectionView/features/ClubTabs/SquadTab/views/TransferPlayer/constants/buildLoadFormSections";
import { buildRenewalBonusSection, buildRenewalSpecialClausesSection } from "../layout/SectionView/features/ClubTabs/SquadTab/views/RenewPlayer/constants/buildRenewalFormSections";
import { getFormRows } from "../pages/Academy/layouts/AcademyContent/components/Player/forms/utils/getFormRows";
import { getTournamentFormRows } from "../pages/Academy/layouts/AcademyContent/components/Tournament/forms/utils/getTournamentFormRows";
import { getMatchFormRows } from "../pages/Academy/layouts/AcademyContent/components/Tournament/features/Match/forms/utils/getMatchFormRows";
import { Players } from "../common/interfaces/playersInfo/players";
import { Field } from "../components/FormSection/types";

afterEach(() => {
  cleanup();
});

const renderFieldsAndAssertNumber = (fields: Field[], ids: string[]) => {
  const fieldMap = new Map(fields.map((f) => [f.id, f]));
  ids.forEach((id) => {
    const field = fieldMap.get(id);
    expect(field, `field ${id} should exist`).toBeDefined();
    const { container, unmount } = render(
      <FormField field={field!} value="" variant="grouped" onChange={vi.fn()} />,
    );
    const input = container.querySelector(`#${id}`) as HTMLInputElement | null;
    expect(input, `input #${id} should render`).not.toBeNull();
    expect(input?.getAttribute("type"), `input #${id} must be type="number"`).toBe("number");
    unmount();
  });
};

describe("All Screens type='number' contract (Padrão FC Barcelona)", () => {
  it("AddSquad_Player renders type='number' for all numeric/formatted fields", () => {
    const sections = getSquadFormFields("ESP", [], ["FC Barcelona"], "Ataque");
    const allFields = sections.flatMap((s) => s.fields.flat()) as Field[];
    renderFieldsAndAssertNumber(allFields, [
      "overall",
      "potential",
      "birthDate",
      "shirtNumber",
      "height",
      "weight",
      "playerValue",
      "salary",
      "contractUntil",
    ]);
  });

  it("AddTransferPlayer (Compra e Empréstimo) renders type='number' for money/percentage fields", () => {
    const buyFields = getAddTransferPlayerStep1Fields("ESP", "Compra", ["FC Barcelona"], {})
      .flatMap((s) => s.fields.flat());
    renderFieldsAndAssertNumber(buyFields, ["playerValue"]);

    const loanFields = getAddTransferPlayerStep1Fields(
      "ESP",
      "Empréstimo",
      ["FC Barcelona"],
      { hasBuyOption: true },
    ).flatMap((s) => s.fields.flat());
    renderFieldsAndAssertNumber(loanFields, [
      "playerValue",
      "salary",
      "wagePercentage",
      "buyOption",
      "sellOnPercentage",
    ]);
  });

  it("TransferPlayerScreen (special exit & loan) renders type='number'", () => {
    const specialFields = buildTransferSections(
      {
        isRetirement: true,
        isEndContract: false,
        isContractTermination: false,
        isReturnLoan: false,
        hasInstallments: false,
        hasPlayerSwap: false,
        hasBonus: false,
        hasOtherClauses: false,
        firstRefusal: false,
        hasBuyOption: false,
      },
      ["FC Barcelona"],
    ).flatMap((s) => s.fields.flat()) as Field[];
    renderFieldsAndAssertNumber(specialFields, ["dateExit"]);

    const loanFields = buildLoanSections(
      {
        isRetirement: false,
        isEndContract: false,
        isContractTermination: false,
        isReturnLoan: false,
        hasInstallments: false,
        hasPlayerSwap: false,
        hasBonus: false,
        hasOtherClauses: false,
        firstRefusal: false,
        hasBuyOption: true,
      },
      { id: "p_pedri", name: "Pedri", loan: true } as Players,
      ["FC Barcelona"],
      false,
      true,
    ).flatMap((s) => s.fields.flat()) as Field[];
    renderFieldsAndAssertNumber(loanFields, [
      "wagePercentage",
      "dateExit",
      "buyOption",
      "sellOnPercentage",
    ]);
  });

  it("AddMatchesScreen renders type='number' for date in Tudo and specific month modes", () => {
    const allMode = getMatchFormFields(["La Liga"], "Tudo").flatMap((s) =>
      s.fields.flat(),
    ) as Field[];
    renderFieldsAndAssertNumber(allMode, ["date"]);

    const monthMode = getMatchFormFields(["La Liga"], "Agosto").flatMap((s) =>
      s.fields.flat(),
    ) as Field[];
    renderFieldsAndAssertNumber(monthMode, ["date"]);
  });

  it("ProposalPlayerTerms & ClauseDedicatedEditView sections render type='number'", () => {
    const contractFields = buildProposalContractSection().rows.flat() as Field[];
    renderFieldsAndAssertNumber(contractFields, [
      "salary",
      "contractTime",
      "signingBonus",
      "agentFee",
    ]);

    const bonusFields = buildRenewalBonusSection([], null, {}).rows.flat() as Field[];
    renderFieldsAndAssertNumber(bonusFields, ["bonusValue"]);

    const specialFields = buildRenewalSpecialClausesSection({}).rows.flat() as Field[];
    renderFieldsAndAssertNumber(specialFields, ["releaseClause"]);

    const clauses = buildSaleClausesSections(
      {
        isRetirement: false,
        isEndContract: false,
        isContractTermination: false,
        isReturnLoan: false,
        hasInstallments: false,
        hasPlayerSwap: true,
        hasBonus: true,
        hasOtherClauses: true,
        firstRefusal: false,
        hasBuyOption: false,
      },
      { bonusCategory: "Desempenho" },
    );
    const clauseFields = [
      ...clauses.transferDetailsSection.fields.flat(),
      ...clauses.playerSwapSection.fields.flat(),
      ...clauses.bonusSection.fields.flat(),
      ...clauses.otherClausesSection.fields.flat(),
    ] as Field[];
    renderFieldsAndAssertNumber(clauseFields, [
      "sellValue",
      "swapPlayerValue",
      "bonusCount",
      "bonusValue",
      "buybackValue",
    ]);
  });

  it("Academy forms (PlayerForm, TournamentForm, MatchForm) render type='number'", () => {
    const rows = getFormRows({
      texts: {
        ageLabel: "Idade",
        agePlaceholder: "17",
        birthDateLabel: "Data de Nascimento",
        birthDatePlaceholder: "DD/MM/AAAA",
        shirtNumberLabel: "Número",
        shirtNumberPlaceholder: "19",
        nameLabel: "Nome",
        namePlaceholder: "Lamine Yamal",
        nationalityLabel: "Nacionalidade",
        nationalityPlaceholder: "ESP",
        sectorLabel: "Setor",
        sectorPlaceholder: "Selecione",
        positionLabel: "Posição",
        positionPlaceholder: "Selecione",
        overallLabel: "Overall",
        overallPlaceholder: "78",
        potentialLabel: "Potencial",
        potentialPlaceholder: "84-94",
        heightLabel: "Altura",
        heightPlaceholder: "180",
        weightLabel: "Peso",
        weightPlaceholder: "72",
        arrivalDateLabel: "Chegada",
        arrivalDatePlaceholder: "DD/MM",
        evolutionDateLabel: "Evolução",
        evolutionDatePlaceholder: "DD/MM",
        annotationsLabel: "Anotações",
        annotationsPlaceholder: "Observações...",
        submitText: "Salvar",
        loadingText: "Salvando",
      },
      sectorsList: ["Ataque"],
      availablePositions: ["PD"],
      sector: "Ataque",
      position: "PD",
      nationality: "ESP",
      setSector: vi.fn(),
      setPosition: vi.fn(),
      setNationality: vi.fn(),
    });
    const { container, unmount: unmountPlayer } = render(
      <AcademyFormRenderer
        formRows={rows}
        onSubmit={vi.fn()}
        submitText="Salvar"
        loadingText="Salvando"
        isLoading={false}
        variant="grouped"
      />,
    );
    ["potential", "birthDate", "arrivalDate", "age", "height", "weight", "overall", "shirtNumber"].forEach((id) => {
      const el = container.querySelector(`#${id}`) as HTMLInputElement | null;
      if (el) expect(el.getAttribute("type")).toBe("number");
    });
    unmountPlayer();

    const tRows = getTournamentFormRows({
      texts: { dateLabel: "Data", datePlaceholder: "DD/MM", submitText: "Salvar", loadingText: "Salvando" } as never,
    });
    const { container: tContainer, unmount: unmountTournament } = render(
      <AcademyFormRenderer formRows={tRows} onSubmit={vi.fn()} submitText="Salvar" loadingText="Salvando" isLoading={false} />,
    );
    expect(tContainer.querySelector("#date")?.getAttribute("type")).toBe("number");
    unmountTournament();

    const mRows = getMatchFormRows({
      texts: {
        dateLabel: "Data",
        datePlaceholder: "DD/MM",
        statusLabel: "Status",
        statusPlaceholder: "Selecione",
        opponentLabel: "Adversário",
        opponentPlaceholder: "Real Madrid",
      } as never,
      teamOptions: ["Real Madrid"],
      statusOptions: ["Vitória"],
      opponentTeam: "",
      setOpponentTeam: vi.fn(),
      status: "",
      setStatus: vi.fn(),
    });
    const { container: mContainer, unmount: unmountMatch } = render(
      <AcademyFormRenderer formRows={mRows} onSubmit={vi.fn()} submitText="Salvar" loadingText="Salvando" isLoading={false} />,
    );
    const matchDateInput = mContainer.querySelector("#date");
    expect(matchDateInput, mContainer.innerHTML).not.toBeNull();
    expect(matchDateInput?.getAttribute("type")).toBe("number");
    unmountMatch();
  });

  it("Standalone modals (ReturnLoanConfirmModal & EditInfoClub) render type='number' and preserve date values", () => {
    const { container: rContainer, unmount } = render(
      <ReturnLoanConfirmModal closeModal={vi.fn()} onConfirm={vi.fn()} />,
    );
    const returnInput = rContainer.querySelector("#returnDate") as HTMLInputElement;
    expect(returnInput.getAttribute("type")).toBe("number");
    fireEvent.change(returnInput, { target: { value: "1107" } });
    expect(returnInput.getAttribute("aria-valuetext")).toBe("11/07");
    unmount();

    const setCreatedAt = vi.fn();
    const { container: eContainer } = render(
      <EditInfoClub
        mode="create"
        clubName="FC Barcelona"
        setClubName={vi.fn()}
        managerName="Hansi Flick"
        setManagerName={vi.fn()}
        createdAt=""
        setCreatedAt={setCreatedAt}
      />,
    );
    const createdAtInput = eContainer.querySelector("#createdAt") as HTMLInputElement;
    expect(createdAtInput.getAttribute("type")).toBe("number");
    fireEvent.change(createdAtInput, { target: { value: "01072026" } });
    expect(setCreatedAt).toHaveBeenCalledWith("01/07/2026");
  });
});
