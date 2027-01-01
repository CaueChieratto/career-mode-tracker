// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import { render, fireEvent, cleanup } from "@testing-library/react";
import { useState } from "react";
import MaskedNumberInput from "../components/MaskedNumberInput";
import FormField from "../components/FormField";
import SearchableSelect from "../components/SearchableSelect";
import { FormInput } from "../pages/Academy/layouts/AcademyContent/components/FormInput";
import { formatRating } from "../common/utils/FormatRating";
import { Field } from "../components/FormSection/types";

afterEach(() => {
  cleanup();
});

const simulateBadInput = (input: HTMLInputElement) => {
  Object.defineProperty(input, "validity", {
    value: { badInput: true },
    configurable: true,
  });
  fireEvent.change(input, { target: { value: "" } });
  Object.defineProperty(input, "validity", {
    value: { badInput: false },
    configurable: true,
  });
};

const dispatchBeforeInput = (
  element: HTMLElement,
  data: string,
  cancelable = true,
) => {
  const event = new InputEvent("beforeinput", {
    data,
    bubbles: true,
    cancelable,
  });
  fireEvent(element, event);
  return event;
};

describe("Mobile Strict Input Lock (IME, badInput, allowlist & limits)", () => {
  it("prevents ':' (badInput) and 4th digit extrapolation on 3-char numeric FormField (minutesPlayed)", () => {
    const minutesField: Field = {
      id: "minutesPlayed",
      name: "Minutos Jogados",
      inputType: "number",
      maxLength: 3,
      icon: null,
    };

    const Wrapper = () => {
      const [val, setVal] = useState("");
      return (
        <FormField
          field={minutesField}
          value={val}
          onChange={(e) => setVal(e.target.value)}
        />
      );
    };

    const { container } = render(<Wrapper />);
    const input = container.querySelector("#minutesPlayed") as HTMLInputElement;
    expect(input.getAttribute("type")).toBe("number");

    fireEvent.change(input, { target: { value: "123" } });
    expect(input.value).toBe("123");

    // Mobile IME sends Unidentified keyDown and non-cancelable beforeinput for ":"
    fireEvent.keyDown(input, { key: "Unidentified" });
    dispatchBeforeInput(input, ":", false);
    simulateBadInput(input);
    expect(input.value).toBe("123");

    // Mobile IME tries to insert a 4th digit ("1234") when state is already "123"
    fireEvent.change(input, { target: { value: "1234" } });
    expect(input.value).toBe("123");
  });

  it("recovers from badInput (':', '-', 'e') in MaskedNumberInput date-short, date-full, range-pair and integer", () => {
    const modes = [
      { mode: "date-short" as const, initial: "0507", expectedText: "05/07" },
      { mode: "date-full" as const, initial: "01072026", expectedText: "01/07/2026" },
      { mode: "range-pair" as const, initial: "8494", expectedText: "84-94" },
      { mode: "integer" as const, initial: "180", expectedText: null },
    ];

    modes.forEach(({ mode, initial, expectedText }) => {
      const { getByTestId, unmount } = render(
        <MaskedNumberInput
          mode={mode}
          maxDigits={mode === "integer" ? 3 : undefined}
          dataTestId={`masked-${mode}`}
        />,
      );
      const input = getByTestId(`masked-${mode}`) as HTMLInputElement;

      fireEvent.change(input, { target: { value: initial } });
      expect(input.value).toBe(initial);

      // Simulate mobile ":" causing badInput
      fireEvent.keyDown(input, { key: "Unidentified" });
      dispatchBeforeInput(input, ":", false);
      simulateBadInput(input);

      expect(input.value).toBe(initial);
      if (expectedText) {
        expect(input.getAttribute("aria-valuetext")).toBe(expectedText);
      }

      // Cancelable beforeinput blocks ":" / "-" / "e" / "/" directly
      const colonEvt = dispatchBeforeInput(input, ":", true);
      expect(colonEvt.defaultPrevented).toBe(true);
      const dashEvt = dispatchBeforeInput(input, "-", true);
      expect(dashEvt.defaultPrevented).toBe(true);
      const slashEvt = dispatchBeforeInput(input, "/", true);
      expect(slashEvt.defaultPrevented).toBe(true);

      unmount();
    });
  });

  it("preserves unlimited digits and decimals like 1,222222 in currency-compact while blocking invalid chars", () => {
    const { container, getByTestId } = render(
      <form>
        <MaskedNumberInput
          name="playerValue"
          mode="currency-compact"
          dataTestId="currency-input"
        />
      </form>,
    );
    const input = getByTestId("currency-input") as HTMLInputElement;
    const form = container.querySelector("form") as HTMLFormElement;

    fireEvent.change(input, { target: { value: "1.222222" } });
    expect(input.value).toBe("1.222222");
    expect(new FormData(form).get("playerValue")).toBe("1.222222");

    // Mobile comma input ("3,999999") via beforeInput preserves all decimal digits
    fireEvent.change(input, { target: { value: "3" } });
    dispatchBeforeInput(input, ",", true);
    dispatchBeforeInput(input, "999999", true);
    expect(input.value).toBe("3.999999");
    expect(new FormData(form).get("playerValue")).toBe("3.999999");

    // ":" is blocked and does not wipe 3.999999
    const colonEvt = dispatchBeforeInput(input, ":", true);
    expect(colonEvt.defaultPrevented).toBe(true);
    simulateBadInput(input);
    expect(input.value).toBe("3.999999");
  });

  it("protects FormInput (Academy) with rating formatting and integer limits", () => {
    const Wrapper = () => {
      const [age, setAge] = useState("");
      const [rating, setRating] = useState("");
      return (
        <div>
          <FormInput
            label="Idade"
            type="number"
            maxLength={2}
            value={age}
            onChange={(e) => setAge(e.target.value)}
          />
          <FormInput
            label="Nota"
            type="number"
            step={0.01}
            strictKind="rating"
            formatValue={formatRating}
            value={rating}
            onChange={(e) => setRating(e.target.value)}
          />
        </div>
      );
    };

    const { container } = render(<Wrapper />);
    const inputs = container.querySelectorAll("input");
    const ageInput = inputs[0] as HTMLInputElement;
    const ratingInput = inputs[1] as HTMLInputElement;

    fireEvent.change(ageInput, { target: { value: "17" } });
    expect(ageInput.value).toBe("17");
    fireEvent.change(ageInput, { target: { value: "179" } });
    expect(ageInput.value).toBe("17");
    simulateBadInput(ageInput);
    expect(ageInput.value).toBe("17");

    fireEvent.change(ratingInput, { target: { value: "85" } });
    expect(ratingInput.value).toBe("8.5");
    simulateBadInput(ratingInput);
    expect(ratingInput.value).toBe("8.5");

    // Repeated "." clicks are blocked and cannot break or extrapolate rating
    const dotEvt = dispatchBeforeInput(ratingInput, ".", true);
    expect(dotEvt.defaultPrevented).toBe(true);
    fireEvent.keyDown(ratingInput, { key: "." });
    expect(ratingInput.value).toBe("8.5");

    fireEvent.change(ratingInput, { target: { value: "835" } });
    expect(ratingInput.value).toBe("8.35");
    fireEvent.change(ratingInput, { target: { value: "8.359" } });
    expect(ratingInput.value).toBe("8.35");
  });

  it("enforces maxLength=3, uppercase and lettersOnly on SearchableSelect (nation)", () => {
    const Wrapper = () => {
      const [nation, setNation] = useState("");
      return (
        <SearchableSelect
          name="nation"
          options={["BRA", "ARG", "ESP"]}
          value={nation}
          maxLength={3}
          transform="uppercase"
          lettersOnly
          onChange={(e) => setNation(e.target.value)}
        />
      );
    };

    const { container } = render(<Wrapper />);
    const input = container.querySelector('input[name="nation"]') as HTMLInputElement;

    fireEvent.change(input, { target: { value: "br1:a s" } });
    expect(input.value).toBe("BRA");

    fireEvent.change(input, { target: { value: "BRAS" } });
    expect(input.value).toBe("BRA");
  });
});
