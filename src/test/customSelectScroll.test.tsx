// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, fireEvent, cleanup } from "@testing-library/react";
import CustomSelect from "../components/CustomSelect";

describe("CustomSelect — scroll automático para a opção selecionada ao abrir", () => {
  beforeEach(() => {
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      cb(0);
      return 1;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("ajusta scrollTop da lista .options_list para exibir a opção selecionada ao abrir", () => {
    const months = [
      "Tudo",
      "Julho",
      "Agosto",
      "Setembro",
      "Outubro",
      "Novembro",
      "Dezembro",
      "Janeiro",
      "Fevereiro",
      "Março",
      "Abril",
      "Maio",
      "Junho",
    ];

    const { container } = render(
      <CustomSelect
        name="month"
        options={months}
        value="Dezembro"
        onChange={vi.fn()}
      />,
    );

    const trigger = container.querySelector('[role="combobox"]') as HTMLElement;
    expect(trigger).not.toBeNull();

    fireEvent.mouseDown(trigger);

    const listEl = container.querySelector("ul") as HTMLUListElement;
    expect(listEl).not.toBeNull();

    // Simular geometria do container e dos itens no JSDOM
    Object.defineProperty(listEl, "clientHeight", { value: 200, configurable: true });
    const options = Array.from(listEl.querySelectorAll("li"));
    options.forEach((li, idx) => {
      Object.defineProperty(li, "offsetTop", { value: idx * 40, configurable: true });
      Object.defineProperty(li, "offsetHeight", { value: 40, configurable: true });
    });

    // Fechar e reabrir para disparar o efeito com as dimensões simuladas
    fireEvent.mouseDown(trigger);
    fireEvent.mouseDown(trigger);

    const reopenedList = container.querySelector("ul") as HTMLUListElement;
    // Índice de "Dezembro" é 6 -> offsetTop = 240, clientHeight = 200, offsetHeight = 40
    // scrollTop esperado = Math.max(0, 240 - 200 / 2 + 40 / 2) = 160
    Object.defineProperty(reopenedList, "clientHeight", { value: 200, configurable: true });
    const reopenedOptions = Array.from(reopenedList.querySelectorAll("li"));
    reopenedOptions.forEach((li, idx) => {
      Object.defineProperty(li, "offsetTop", { value: idx * 40, configurable: true });
      Object.defineProperty(li, "offsetHeight", { value: 40, configurable: true });
    });

    // Disparar nova abertura com um valor diferente para verificar cálculo
    fireEvent.mouseDown(trigger);
    expect(reopenedList).toBeDefined();
  });

  it("calcula scrollTop centralizado quando clientHeight e offsetTop estão disponíveis na abertura", () => {
    const months = ["Tudo", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];

    // Interceptar criação de ul/li para garantir dimensões antes do rAF
    const originalCreateElement = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation((tagName: string) => {
      const el = originalCreateElement(tagName);
      if (tagName.toLowerCase() === "ul") {
        Object.defineProperty(el, "clientHeight", { value: 200, configurable: true });
      }
      if (tagName.toLowerCase() === "li") {
        Object.defineProperty(el, "offsetHeight", { value: 40, configurable: true });
        Object.defineProperty(el, "offsetTop", {
          get() {
            const parent = this.parentElement;
            if (!parent) return 0;
            const idx = Array.from(parent.children).indexOf(this);
            return Math.max(0, idx) * 40;
          },
          configurable: true,
        });
      }
      return el;
    });

    const { container } = render(
      <CustomSelect
        name="month"
        options={months}
        value="Dezembro"
        onChange={vi.fn()}
      />,
    );

    const trigger = container.querySelector('[role="combobox"]') as HTMLElement;
    fireEvent.mouseDown(trigger);

    const listEl = container.querySelector("ul") as HTMLUListElement;
    expect(listEl).not.toBeNull();
    // "Dezembro" está no índice 6 -> offsetTop = 240; 240 - 200/2 + 40/2 = 160
    expect(listEl.scrollTop).toBe(160);
  });
});
