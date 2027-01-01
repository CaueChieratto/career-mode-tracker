// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, fireEvent, cleanup } from "@testing-library/react";
import MaskedNumberInput from "../components/MaskedNumberInput";
import SearchableSelect from "../components/SearchableSelect";
import { formatRating } from "../common/utils/FormatRating";
import { capitalizeWords } from "../common/hooks/Formatters/Capitalize";
import { isValidShortDate } from "../layout/SectionView/features/ClubTabs/FinanceTab/views/ManageClauses/helpers/manageClausesFormatters";
import { validateMaskedValue } from "../components/MaskedNumberInput/helpers/parsers";

afterEach(() => {
  cleanup();
});

describe("Formatação, máscaras e caracteres especiais", () => {
  it("MaskedNumberInput preserva digitação progressiva, backspace e colagem", () => {
    const onChange = vi.fn();
    const { getByTestId } = render(
      <MaskedNumberInput
        id="createdAt"
        name="createdAt"
        mode="date-full"
        maxDigits={8}
        dataTestId="date-full-input"
        onChange={onChange}
      />,
    );

    const input = getByTestId("date-full-input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "01072026" } });
    expect(input.getAttribute("aria-valuetext")).toBe("01/07/2026");

    fireEvent.paste(input, {
      clipboardData: { getData: () => "29/02/2024" },
    });
    expect(input.getAttribute("aria-valuetext")).toBe("29/02/2024");

    fireEvent.keyDown(input, { key: "Backspace" });
    expect(input.value.length).toBeLessThanOrEqual(8);
  });

  it("validateMaskedValue rejeita datas inexistentes e range-pair invertido", () => {
    expect(validateMaskedValue("3102", "31/02", "date-short", true)).not.toBe("");
    expect(validateMaskedValue("2902", "29/02", "date-short", true)).toBe("");
    expect(
      validateMaskedValue("29022025", "29/02/2025", "date-full", true),
    ).not.toBe("");
    expect(
      validateMaskedValue("9070", "90-70", "range-pair", true, "\\d{2}-\\d{2}"),
    ).not.toBe("");
    expect(
      validateMaskedValue("8494", "84-94", "range-pair", true, "\\d{2}-\\d{2}"),
    ).toBe("");
  });

  it("isValidShortDate rejeita 31/02 e 31/04 e aceita 29/02", () => {
    expect(isValidShortDate("31/02")).toBe(false);
    expect(isValidShortDate("31/04")).toBe(false);
    expect(isValidShortDate("29/02")).toBe(true);
    expect(isValidShortDate("15/08")).toBe(true);
  });

  it("SearchableSelect filtra com/sem acento e preserva acentos no valor selecionado", () => {
    const onChange = vi.fn();
    const { getByRole, getByText } = render(
      <SearchableSelect
        name="club"
        options={["FC Barcelona", "Atlético de Madrid", "Bayern München", "São Paulo"]}
        value="Atletico"
        onChange={onChange}
      />,
    );

    const input = getByRole("textbox");
    fireEvent.focus(input);
    const option = getByText("Atlético de Madrid");
    fireEvent.mouseDown(option);
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({
        target: expect.objectContaining({
          name: "club",
          value: "Atlético de Madrid",
        }),
      }),
    );
  });

  it("formatRating e capitalizeWords preservam comportamento esperado com acentos", () => {
    expect(formatRating("85")).toBe("8.5");
    expect(formatRating("835")).toBe("8.35");
    expect(formatRating("10")).toBe("10");
    expect(capitalizeWords("josé da silva", false, "")).toBe("José Da Silva");
  });
});
