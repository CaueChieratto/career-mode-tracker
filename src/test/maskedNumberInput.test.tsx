// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, fireEvent, cleanup } from "@testing-library/react";
import MaskedNumberInput from "../components/MaskedNumberInput";

afterEach(() => {
  cleanup();
});

const dispatchBeforeInput = (element: HTMLElement, data: string) => {
  const event = new InputEvent("beforeinput", {
    data,
    bubbles: true,
    cancelable: true,
  });
  fireEvent(element, event);
};

describe("MaskedNumberInput", () => {
  it("renders type='number' for all 6 modes", () => {
    const modes = [
      "integer",
      "date-short",
      "date-full",
      "day-only",
      "range-pair",
      "currency-compact",
    ] as const;

    modes.forEach((mode) => {
      const { getByTestId, unmount } = render(
        <MaskedNumberInput mode={mode} dataTestId={`input-${mode}`} />,
      );
      const input = getByTestId(`input-${mode}`) as HTMLInputElement;
      expect(input.getAttribute("type")).toBe("number");
      expect(input.getAttribute("inputmode")).toBeNull();
      unmount();
    });
  });

  describe("date-short", () => {
    it("formats digits as DD/MM, preserves leading zero, and sends canonical FormData", () => {
      const onChange = vi.fn();
      const { container, getByTestId } = render(
        <form>
          <MaskedNumberInput
            id="date"
            name="date"
            mode="date-short"
            dataTestId="date-input"
            onChange={onChange}
          />
        </form>,
      );

      const input = getByTestId("date-input") as HTMLInputElement;
      fireEvent.change(input, { target: { value: "0507" } });

      expect(input.value).toBe("0507");
      expect(input.getAttribute("aria-valuetext")).toBe("05/07");
      expect(onChange).toHaveBeenLastCalledWith(
        expect.objectContaining({
          target: expect.objectContaining({ name: "date", value: "05/07" }),
        }),
      );

      const form = container.querySelector("form") as HTMLFormElement;
      const formData = new FormData(form);
      expect(formData.getAll("date")).toEqual(["05/07"]);
    });

    it("parses pasted full date into DD/MM and supports smooth backspace", () => {
      const { getByTestId } = render(
        <MaskedNumberInput name="date" mode="date-short" dataTestId="date-input" />,
      );
      const input = getByTestId("date-input") as HTMLInputElement;

      fireEvent.paste(input, {
        clipboardData: { getData: () => "10/10/2026" },
      });
      expect(input.value).toBe("1010");
      expect(input.getAttribute("aria-valuetext")).toBe("10/10");

      fireEvent.change(input, { target: { value: "101" } });
      expect(input.getAttribute("aria-valuetext")).toBe("10/1");
      fireEvent.change(input, { target: { value: "10" } });
      expect(input.getAttribute("aria-valuetext")).toBe("10");
      fireEvent.change(input, { target: { value: "1" } });
      expect(input.getAttribute("aria-valuetext")).toBe("1");
      fireEvent.change(input, { target: { value: "" } });
      expect(input.getAttribute("aria-valuetext")).toBeNull();
    });
  });

  describe("date-full", () => {
    it("formats Lamine Yamal birthDate 13072007 as 13/07/2007 and truncates extra digits", () => {
      const { getByTestId } = render(
        <MaskedNumberInput
          name="birthDate"
          mode="date-full"
          dataTestId="birth-input"
        />,
      );
      const input = getByTestId("birth-input") as HTMLInputElement;

      fireEvent.change(input, { target: { value: "1307200799" } });
      expect(input.value).toBe("13072007");
      expect(input.getAttribute("aria-valuetext")).toBe("13/07/2007");

      fireEvent.paste(input, {
        clipboardData: { getData: () => "24-06-1987" },
      });
      expect(input.value).toBe("24061987");
      expect(input.getAttribute("aria-valuetext")).toBe("24/06/1987");
    });
  });

  describe("day-only", () => {
    it("preserves leading zero and limits to 2 digits", () => {
      const { getByTestId } = render(
        <MaskedNumberInput name="date" mode="day-only" dataTestId="day-input" />,
      );
      const input = getByTestId("day-input") as HTMLInputElement;

      fireEvent.change(input, { target: { value: "059" } });
      expect(input.value).toBe("05");
      expect(input.getAttribute("aria-valuetext")).toBe("05");
    });
  });

  describe("range-pair", () => {
    it("formats 8494 as 84-94, handles paste, and validates required NN-NN", () => {
      const { getByTestId } = render(
        <MaskedNumberInput
          name="potential"
          mode="range-pair"
          required
          pattern="\d{2}-\d{2}"
          dataTestId="pot-input"
        />,
      );
      const input = getByTestId("pot-input") as HTMLInputElement;

      fireEvent.change(input, { target: { value: "84" } });
      expect(input.validity.valid).toBe(false);

      fireEvent.change(input, { target: { value: "8494" } });
      expect(input.getAttribute("aria-valuetext")).toBe("84-94");
      expect(input.validity.valid).toBe(true);

      fireEvent.paste(input, {
        clipboardData: { getData: () => "80 - 90" },
      });
      expect(input.value).toBe("8090");
      expect(input.getAttribute("aria-valuetext")).toBe("80-90");
    });
  });

  describe("currency-compact", () => {
    it("keeps plain numbers as typed without auto-compacting and supports desktop k/m/b shortcuts", () => {
      const onChange = vi.fn();
      const { container, getByTestId } = render(
        <form>
          <MaskedNumberInput
            id="releaseClause"
            name="releaseClause"
            mode="currency-compact"
            dataTestId="money-input"
            onChange={onChange}
          />
        </form>,
      );

      const input = getByTestId("money-input") as HTMLInputElement;
      const form = container.querySelector("form") as HTMLFormElement;

      fireEvent.change(input, { target: { value: "500" } });
      expect(input.getAttribute("aria-valuetext")).toBe("500");
      expect(new FormData(form).get("releaseClause")).toBe("500");

      fireEvent.change(input, { target: { value: "100000" } });
      expect(input.value).toBe("100000");
      expect(input.getAttribute("aria-valuetext")).toBe("100000");
      expect(new FormData(form).get("releaseClause")).toBe("100000");

      fireEvent.change(input, { target: { value: "1200000" } });
      expect(input.getAttribute("aria-valuetext")).toBe("1200000");
      expect(new FormData(form).get("releaseClause")).toBe("1200000");

      // Desktop shortcut: 1.5 + m -> mantissa 1.5, unit M -> 1.5M
      fireEvent.change(input, { target: { value: "1" } });
      fireEvent.keyDown(input, { key: "," });
      expect(input.getAttribute("aria-valuetext")).toBe("1.");
      fireEvent.change(input, { target: { value: "1.5" } });
      fireEvent.keyDown(input, { key: "m" });
      expect(input.value).toBe("1.5");
      expect(input.getAttribute("aria-valuetext")).toBe("1.5M");
      expect(new FormData(form).get("releaseClause")).toBe("1.5M");
    });

    it("supports direct typing of 1m, 1.2m, 3,9k, 2.5M, 500k/K, and 1,2b/B via keyDown and mobile IME beforeInput", () => {
      const { container, getByTestId } = render(
        <form>
          <MaskedNumberInput
            name="playerValue"
            mode="currency-compact"
            dataTestId="money-input"
          />
        </form>,
      );
      const input = getByTestId("money-input") as HTMLInputElement;
      const form = container.querySelector("form") as HTMLFormElement;

      // 1 + m
      fireEvent.change(input, { target: { value: "1" } });
      fireEvent.keyDown(input, { key: "m" });
      expect(input.value).toBe("1");
      expect(input.getAttribute("aria-valuetext")).toBe("1M");
      expect(new FormData(form).get("playerValue")).toBe("1M");

      // 1 + . + 2 + m (including beforeInput digit after trailing dot)
      fireEvent.change(input, { target: { value: "" } });
      fireEvent.change(input, { target: { value: "1" } });
      fireEvent.keyDown(input, { key: "." });
      expect(input.getAttribute("aria-valuetext")).toBe("1.");
      dispatchBeforeInput(input, "2");
      fireEvent.keyDown(input, { key: "m" });
      expect(input.value).toBe("1.2");
      expect(input.getAttribute("aria-valuetext")).toBe("1.2M");
      expect(new FormData(form).get("playerValue")).toBe("1.2M");

      // 3 + , + 9 + k (mobile IME Unidentified keyDown + beforeInput)
      fireEvent.change(input, { target: { value: "" } });
      fireEvent.change(input, { target: { value: "3" } });
      fireEvent.keyDown(input, { key: "Unidentified" });
      dispatchBeforeInput(input, ",");
      dispatchBeforeInput(input, "9");
      fireEvent.keyDown(input, { key: "Unidentified" });
      dispatchBeforeInput(input, "k");
      expect(input.value).toBe("3.9");
      expect(input.getAttribute("aria-valuetext")).toBe("3.9k");
      expect(new FormData(form).get("playerValue")).toBe("3.9k");

      // 2.5M uppercase
      fireEvent.change(input, { target: { value: "" } });
      fireEvent.change(input, { target: { value: "2.5" } });
      fireEvent.keyDown(input, { key: "M" });
      expect(input.value).toBe("2.5");
      expect(input.getAttribute("aria-valuetext")).toBe("2.5M");
      expect(new FormData(form).get("playerValue")).toBe("2.5M");

      // 500k / K
      fireEvent.change(input, { target: { value: "" } });
      fireEvent.change(input, { target: { value: "500" } });
      fireEvent.keyDown(input, { key: "K" });
      expect(input.getAttribute("aria-valuetext")).toBe("500k");
      expect(new FormData(form).get("playerValue")).toBe("500k");

      // 1,2b / B via IME beforeInput
      fireEvent.change(input, { target: { value: "" } });
      fireEvent.change(input, { target: { value: "1" } });
      dispatchBeforeInput(input, ",");
      dispatchBeforeInput(input, "2");
      fireEvent.keyDown(input, { key: "Unidentified" });
      dispatchBeforeInput(input, "B");
      expect(input.getAttribute("aria-valuetext")).toBe("1.2B");
      expect(new FormData(form).get("playerValue")).toBe("1.2B");
    });

    it("erases multiplier first on Backspace (3.5M -> 3.5 -> 3.5k) and supports normal Backspace on mantissa", () => {
      const { getByTestId } = render(
        <MaskedNumberInput
          name="playerValue"
          mode="currency-compact"
          dataTestId="money-input"
        />,
      );
      const input = getByTestId("money-input") as HTMLInputElement;

      fireEvent.change(input, { target: { value: "3.5" } });
      fireEvent.keyDown(input, { key: "m" });
      expect(input.getAttribute("aria-valuetext")).toBe("3.5M");

      // Backspace erases "M" first, leaving "3.5", then typing "k" produces "3.5k"
      fireEvent.keyDown(input, { key: "Backspace" });
      expect(input.value).toBe("3.5");
      expect(input.getAttribute("aria-valuetext")).toBe("3.5");

      fireEvent.keyDown(input, { key: "k" });
      expect(input.getAttribute("aria-valuetext")).toBe("3.5k");

      // Full Backspace sequence: 3.5k -> 3.5 -> 3. -> 3 -> ""
      fireEvent.keyDown(input, { key: "Backspace" });
      expect(input.getAttribute("aria-valuetext")).toBe("3.5");
      fireEvent.keyDown(input, { key: "Backspace" });
      expect(input.getAttribute("aria-valuetext")).toBe("3.");
      fireEvent.keyDown(input, { key: "Backspace" });
      expect(input.getAttribute("aria-valuetext")).toBe("3");
      fireEvent.keyDown(input, { key: "Backspace" });
      expect(input.getAttribute("aria-valuetext")).toBeNull();
      expect(input.value).toBe("");
    });

    it("handles badInput intermediate decimal state and strips trailing dot on blur", () => {
      const onChange = vi.fn();
      const { container, getByTestId } = render(
        <form>
          <MaskedNumberInput
            name="playerValue"
            mode="currency-compact"
            dataTestId="money-input"
            onChange={onChange}
          />
        </form>,
      );
      const input = getByTestId("money-input") as HTMLInputElement;
      const form = container.querySelector("form") as HTMLFormElement;

      fireEvent.change(input, { target: { value: "2" } });
      fireEvent.keyDown(input, { key: "." });
      fireEvent.keyDown(input, { key: "m" });
      expect(input.getAttribute("aria-valuetext")).toBe("2.M");

      // Simulate browser reporting empty value with badInput=true while trailing dot is active
      Object.defineProperty(input, "validity", {
        configurable: true,
        get: () => ({ badInput: true }),
      });
      fireEvent.change(input, { target: { value: "" } });
      delete (input as unknown as { validity?: unknown }).validity;
      expect(input.getAttribute("aria-valuetext")).toBe("2.M");

      // Blur strips trailing dot -> 2M
      fireEvent.blur(input);
      expect(input.value).toBe("2");
      expect(input.getAttribute("aria-valuetext")).toBe("2M");
      expect(new FormData(form).get("playerValue")).toBe("2M");
    });

    it("parses pasted currency strings with symbol, commas, and thousands separators", () => {
      const { container, getByTestId } = render(
        <form>
          <MaskedNumberInput
            name="playerValue"
            mode="currency-compact"
            dataTestId="money-input"
          />
        </form>,
      );
      const input = getByTestId("money-input") as HTMLInputElement;
      const form = container.querySelector("form") as HTMLFormElement;

      fireEvent.paste(input, {
        clipboardData: { getData: () => "€ 1,5M" },
      });
      expect(input.value).toBe("1.5");
      expect(input.getAttribute("aria-valuetext")).toBe("1.5M");
      expect(new FormData(form).get("playerValue")).toBe("1.5M");

      fireEvent.paste(input, {
        clipboardData: { getData: () => "1.500.000" },
      });
      expect(input.value).toBe("1500000");
      expect(input.getAttribute("aria-valuetext")).toBe("1500000");
    });

    it("supports controlled and uncontrolled values with multipliers", () => {
      const { getByTestId, rerender } = render(
        <MaskedNumberInput
          name="playerValue"
          mode="currency-compact"
          value="2.5M"
          dataTestId="controlled-input"
        />,
      );
      const controlled = getByTestId("controlled-input") as HTMLInputElement;
      expect(controlled.value).toBe("2.5");
      expect(controlled.getAttribute("aria-valuetext")).toBe("2.5M");

      rerender(
        <MaskedNumberInput
          name="playerValue"
          mode="currency-compact"
          value="750k"
          dataTestId="controlled-input"
        />,
      );
      expect(controlled.value).toBe("750");
      expect(controlled.getAttribute("aria-valuetext")).toBe("750k");

      const { container, getByTestId: getUncontrolled } = render(
        <form>
          <MaskedNumberInput
            name="salary"
            mode="currency-compact"
            defaultValue="1.2M"
            dataTestId="uncontrolled-input"
          />
        </form>,
      );
      const uncontrolled = getUncontrolled("uncontrolled-input") as HTMLInputElement;
      const form = container.querySelector("form") as HTMLFormElement;
      expect(uncontrolled.value).toBe("1.2");
      expect(uncontrolled.getAttribute("aria-valuetext")).toBe("1.2M");
      expect(new FormData(form).get("salary")).toBe("1.2M");
    });

    it("deletes digits normally on backspace when no unit is set and supports step='any'", () => {
      const { getByTestId } = render(
        <MaskedNumberInput
          name="playerValue"
          mode="currency-compact"
          dataTestId="money-input"
        />,
      );
      const input = getByTestId("money-input") as HTMLInputElement;
      expect(input.getAttribute("step")).toBe("any");

      fireEvent.change(input, { target: { value: "1200000" } });
      expect(input.getAttribute("aria-valuetext")).toBe("1200000");
      fireEvent.change(input, { target: { value: "120000" } });
      expect(input.getAttribute("aria-valuetext")).toBe("120000");
      fireEvent.change(input, { target: { value: "12000" } });
      expect(input.getAttribute("aria-valuetext")).toBe("12000");
      fireEvent.change(input, { target: { value: "1200" } });
      expect(input.getAttribute("aria-valuetext")).toBe("1200");
      fireEvent.change(input, { target: { value: "120" } });
      expect(input.getAttribute("aria-valuetext")).toBe("120");
    });
  });

  describe("integer", () => {
    it("blocks invalid keys and truncates maxDigits", () => {
      const { getByTestId } = render(
        <MaskedNumberInput
          name="height"
          mode="integer"
          maxDigits={3}
          dataTestId="int-input"
        />,
      );
      const input = getByTestId("int-input") as HTMLInputElement;

      const blocked = ["e", "E", "+", "-", ".", ","];
      blocked.forEach((key) => {
        const evt = fireEvent.keyDown(input, { key });
        expect(evt).toBe(false); // preventDefault called
      });

      fireEvent.change(input, { target: { value: "1809" } });
      expect(input.value).toBe("180");
    });
  });

  describe("activePlaceholderValue & accessibility", () => {
    it("renders single hidden input and overlay aria-hidden=true", () => {
      const { container, getByTestId } = render(
        <form>
          <MaskedNumberInput
            id="playerValue"
            name="playerValue"
            mode="currency-compact"
            activePlaceholderValue="€90M"
            dataTestId="val-input"
          />
        </form>,
      );

      const form = container.querySelector("form") as HTMLFormElement;
      const hiddenInputs = container.querySelectorAll('input[type="hidden"][name="playerValue"]');
      expect(hiddenInputs).toHaveLength(1);
      expect(new FormData(form).getAll("playerValue")).toEqual(["€90M"]);

      const overlay = container.querySelector('[aria-hidden="true"]');
      expect(overlay).not.toBeNull();
      expect(overlay?.textContent).toBe("€90M");

      const input = getByTestId("val-input") as HTMLInputElement;
      expect(input.getAttribute("name")).toBeNull();
      expect(input.getAttribute("aria-valuetext")).toBe("€90M");
    });
  });
});
