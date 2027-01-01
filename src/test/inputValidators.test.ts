// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import {
  isLeapYear,
  isValidCalendarDate,
  validateFullDate,
  validateShortDate,
  validateDayOfMonth,
  hasControlChars,
  validateEntityName,
  validateCountryCode,
  validateIntegerRange,
  validateDecimalRange,
  validatePercentage,
  validateRangePair,
  validateCurrencyAmount,
  validateMatchMinute,
  validateMaxNumericDigits,
  validateEmail,
  validatePassword,
  validateHexColor,
  validateImageFile,
  sanitizeAnnotationHtml,
  assertValidCareerInput,
  assertValidMatchInput,
  assertValidTableRowInput,
  assertValidFinancialEntryInput,
  assertValidAcademyPlayerInput,
} from "../common/validators";
import { FIFA_COUNTRY_CODES } from "../common/constants/FIFA_COUNTRY_CODES";

describe("dateValidators", () => {
  it("detecta anos bissextos corretamente", () => {
    expect(isLeapYear(2024)).toBe(true);
    expect(isLeapYear(2000)).toBe(true);
    expect(isLeapYear(2025)).toBe(false);
    expect(isLeapYear(2100)).toBe(false);
  });

  it("valida datas de calendário reais incluindo 29/02", () => {
    expect(isValidCalendarDate(29, 2, 2024)).toBe(true);
    expect(isValidCalendarDate(29, 2, 2025)).toBe(false);
    expect(isValidCalendarDate(31, 4, 2026)).toBe(false);
    expect(isValidCalendarDate(31, 1, 2026)).toBe(true);
    expect(isValidCalendarDate(0, 1, 2026)).toBe(false);
    expect(isValidCalendarDate(15, 13, 2026)).toBe(false);
  });

  it("valida data completa DD/MM/AAAA", () => {
    expect(validateFullDate("29/02/2024").valid).toBe(true);
    expect(validateFullDate("29/02/2025").valid).toBe(false);
    expect(validateFullDate("99/99/9999").valid).toBe(false);
    expect(validateFullDate("", { required: false }).valid).toBe(true);
    expect(validateFullDate("", { required: true }).valid).toBe(false);
  });

  it("valida data curta DD/MM rejeitando 31/02 e permitindo 29/02 sem ano", () => {
    expect(validateShortDate("29/02").valid).toBe(true);
    expect(validateShortDate("30/02").valid).toBe(false);
    expect(validateShortDate("31/02").valid).toBe(false);
    expect(validateShortDate("31/04").valid).toBe(false);
    expect(validateShortDate("15/08").valid).toBe(true);
  });

  it("valida dia do mês conforme mês selecionado", () => {
    expect(validateDayOfMonth("29", "Fevereiro", { year: 2024 }).valid).toBe(
      true,
    );
    expect(validateDayOfMonth("29", "Fevereiro", { year: 2025 }).valid).toBe(
      false,
    );
    expect(validateDayOfMonth("31", "Abril").valid).toBe(false);
    expect(validateDayOfMonth("31", "Janeiro").valid).toBe(true);
    expect(validateDayOfMonth("0", "Janeiro").valid).toBe(false);
  });
});

describe("textValidators", () => {
  it("preserva acentuação PT-BR, apóstrofos, hífens, pontos, &, aspas e Unicode", () => {
    const validNames = [
      "Gonçalo Inácio",
      "N'Golo Kanté",
      "Jean-Clair Todibo",
      "1. FC Köln",
      "Brighton & Hove Albion",
      "Ødegaard",
      "Łukasz Fabiański",
      "Müller",
      'José "Pepe" Silva',
      "久保建英",
      "Акинфеев",
      "محمد صلاح",
      "FC Barcelona 🚀",
    ];
    for (const name of validNames) {
      expect(validateEntityName(name, "Nome", { required: true }).valid).toBe(
        true,
      );
    }
  });

  it("rejeita vazio obrigatório, apenas espaços e caracteres de controle ASCII", () => {
    expect(validateEntityName("", "Nome", { required: true }).valid).toBe(
      false,
    );
    expect(validateEntityName("   ", "Nome", { required: true }).valid).toBe(
      false,
    );
    expect(hasControlChars("Teste\u0000")).toBe(true);
    expect(validateEntityName("Teste\u0007", "Nome").valid).toBe(false);
    expect(validateEntityName("Teste\u001F", "Nome").valid).toBe(false);
  });

  it("valida códigos de país FIFA", () => {
    expect(validateCountryCode("BRA", FIFA_COUNTRY_CODES).valid).toBe(true);
    expect(validateCountryCode("esp", FIFA_COUNTRY_CODES).valid).toBe(true);
    expect(validateCountryCode("ZZZ", FIFA_COUNTRY_CODES).valid).toBe(false);
  });
});

describe("numberValidators", () => {
  it("valida minutesPlayed sem limites esportivos, aceitando até 3 dígitos (0..999) e rejeitando 1000+", () => {
    for (const valid of ["0", "45", "90", "130", "999", 0, 45, 90, 130, 999]) {
      expect(
        validateMaxNumericDigits(valid, "Minutos Jogados", { maxDigits: 3 })
          .valid,
      ).toBe(true);
    }
    expect(
      validateMaxNumericDigits("1000", "Minutos Jogados", { maxDigits: 3 })
        .valid,
    ).toBe(false);
    expect(
      validateMaxNumericDigits(1000, "Minutos Jogados", { maxDigits: 3 }).valid,
    ).toBe(false);
    expect(
      validateMaxNumericDigits("-5", "Minutos Jogados", { maxDigits: 3 }).valid,
    ).toBe(false);
    expect(
      validateMaxNumericDigits("12.5", "Minutos Jogados", { maxDigits: 3 })
        .valid,
    ).toBe(false);
  });

  it("valida minutos de eventos de partida (1..130)", () => {
    expect(validateMatchMinute("1", "Minuto").valid).toBe(true);
    expect(validateMatchMinute("130", "Minuto").valid).toBe(true);
    expect(validateMatchMinute("0", "Minuto").valid).toBe(false);
    expect(validateMatchMinute("131", "Minuto").valid).toBe(false);
  });

  it("valida inteiros, decimais, porcentagens e range-pair", () => {
    expect(validateIntegerRange("85", "Overall", { min: 1, max: 99 }).valid).toBe(true);
    expect(validateIntegerRange("100", "Overall", { min: 1, max: 99 }).valid).toBe(false);
    expect(validateDecimalRange("8.35", "Nota", { min: 0, max: 10, maxDecimals: 2 }).valid).toBe(true);
    expect(validateDecimalRange("10.1", "Nota", { min: 0, max: 10 }).valid).toBe(false);
    expect(validatePercentage("0", "Posse").valid).toBe(true);
    expect(validatePercentage("100", "Posse").valid).toBe(true);
    expect(validatePercentage("101", "Posse").valid).toBe(false);
    expect(validatePercentage("-1", "Posse").valid).toBe(false);
    expect(validateRangePair("84-94", "Potencial", { min: 1, max: 99 }).valid).toBe(true);
    expect(validateRangePair("94-84", "Potencial", { min: 1, max: 99 }).valid).toBe(false);
    expect(validateRangePair("84-", "Potencial", { min: 1, max: 99 }).valid).toBe(false);
  });

  it("valida valores monetários compactos", () => {
    expect(validateCurrencyAmount("50M", "Valor").valid).toBe(true);
    expect(validateCurrencyAmount("1.2M", "Valor").valid).toBe(true);
    expect(validateCurrencyAmount("500k", "Valor").valid).toBe(true);
    expect(validateCurrencyAmount("1,5B", "Valor").valid).toBe(true);
    expect(validateCurrencyAmount("0", "Valor", { allowZero: true }).valid).toBe(true);
    expect(validateCurrencyAmount("0", "Valor", { allowZero: false }).valid).toBe(false);
    expect(validateCurrencyAmount("-10M", "Valor").valid).toBe(false);
    expect(validateCurrencyAmount("abc", "Valor").valid).toBe(false);
  });
});

describe("authAndMediaValidators e sanitizeAnnotationHtml", () => {
  it("valida email, senha, cor hex e imagem", () => {
    expect(validateEmail("tecnico@barcelona.com").valid).toBe(true);
    expect(validateEmail("invalido").valid).toBe(false);
    expect(validatePassword("123456", { minLength: 6 }).valid).toBe(true);
    expect(validatePassword("123", { minLength: 6 }).valid).toBe(false);
    expect(validateHexColor("#004D98", "Cor").valid).toBe(true);
    expect(validateHexColor("azul", "Cor").valid).toBe(false);

    const png = new File(["ok"], "escudo.png", { type: "image/png" });
    const txt = new File(["no"], "notes.txt", { type: "text/plain" });
    expect(validateImageFile(png, { required: true }).valid).toBe(true);
    expect(validateImageFile(txt, { required: true }).valid).toBe(false);
  });

  it("sanitiza XSS preservando formatação segura, acentos e emojis", () => {
    const dirty =
      '<b onclick="alert(1)">Craque áéíóú &amp; "10" 🚀</b><script>alert("xss")</script><img src=x onerror=alert(1)><font size="4">Nota</font><a href="javascript:alert(1)">link</a>';
    const clean = sanitizeAnnotationHtml(dirty);
    expect(clean).not.toContain("<script");
    expect(clean).not.toContain("onclick");
    expect(clean).not.toContain("onerror");
    expect(clean).not.toContain("javascript:");
    expect(clean).toContain("<b>Craque áéíóú");
    expect(clean).toContain("🚀</b>");
    expect(clean).toContain('<font size="4">Nota</font>');

    const commentEdgeCases =
      '<script>var a="<!--";</script><b>AfterScript</b><!-- comentario --><style>/* <!-- */ body{}</style><i>AfterStyle</i><!-- fim -->';
    const cleanCommentEdgeCases = sanitizeAnnotationHtml(commentEdgeCases);
    expect(cleanCommentEdgeCases).toBe("<b>AfterScript</b><i>AfterStyle</i>");
  });

  it("sanitiza XSS no fallback Node sem DOMParser contra vetores avançados", () => {
    vi.stubGlobal("DOMParser", undefined);
    try {
      const vectors = [
        '<b/onclick=alert(1)>A</b>',
        '<b\nonload=alert(1)>B</b>',
        '<b title=">" onmouseover=alert(1)>C</b>',
        '<scr<script>ipt>alert(1)</script>',
        '<svg onload=alert(1)><circle/></svg>',
        '<iframe src="javascript:alert(1)">x</iframe>',
        '<object data="x">payload</object><embed src="x">y<math>z</math><noscript><img src=x onerror=alert(1)></noscript>',
        '<span style="color:red; background:&#x75;rl(javascript:alert(1)); font-weight:bold">Estilo</span>',
        '<!-- <script>alert(1)</script> --><font size="5" onclick="x">áéíóú ⚽</font> 2 < 3',
        '<script>var a="<!--";</script><b>AfterScript</b><!-- --><style>/* <!-- */ body{}</style><i>AfterStyle</i>',
      ].join("");

      const clean = sanitizeAnnotationHtml(vectors);
      expect(clean).not.toMatch(/<script/i);
      expect(clean).not.toMatch(/<svg/i);
      expect(clean).not.toMatch(/<iframe/i);
      expect(clean).not.toMatch(/<object/i);
      expect(clean).not.toMatch(/<embed/i);
      expect(clean).not.toMatch(/<math/i);
      expect(clean).not.toMatch(/<noscript/i);
      expect(clean).not.toMatch(/on(?:click|load|mouseover|error)\s*=/i);
      expect(clean).not.toMatch(/javascript:/i);
      expect(clean).not.toContain("payload");
      expect(clean).not.toContain("title=");
      expect(clean).toContain("<b>A</b>");
      expect(clean).toContain("<b>B</b>");
      expect(clean).toContain("<b>C</b>");
      expect(clean).toContain('<span style="font-weight:bold">Estilo</span>');
      expect(clean).toContain('<font size="5">áéíóú ⚽</font>');
      expect(clean).toContain("2 &lt; 3");
      expect(clean).toContain("<b>AfterScript</b><i>AfterStyle</i>");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("serviceGuards", () => {
  it("bloqueia payloads inválidos e aceita payloads válidos incluindo minutesPlayed 999", () => {
    expect(() =>
      assertValidCareerInput({ clubName: "FC Barcelona", managerName: "Hansi Flick", colorsTeams: ["#004D98", "#A50044"] }),
    ).not.toThrow();
    expect(() =>
      assertValidCareerInput({ clubName: "   " }),
    ).toThrow();

    expect(() =>
      assertValidMatchInput({
        homeTeam: "FC Barcelona",
        awayTeam: "Real Madrid",
        playerStats: [{ playerId: "1", minutesPlayed: 999, rating: 9.5 } as never],
      }),
    ).not.toThrow();
    expect(() =>
      assertValidMatchInput({
        playerStats: [{ playerId: "1", minutesPlayed: 1000 } as never],
      }),
    ).toThrow();

    expect(() =>
      assertValidTableRowInput({ name: "FC Barcelona", played: 10, won: 8 }),
    ).not.toThrow();
    expect(() =>
      assertValidTableRowInput({ name: "FC Barcelona", won: -1 }),
    ).toThrow();

    expect(() =>
      assertValidFinancialEntryInput({ category: "Premiação", amount: 5000000 }),
    ).not.toThrow();
    expect(() =>
      assertValidFinancialEntryInput({ category: "Premiação", amount: 0 }),
    ).toThrow();

    const academyPayload = Object.freeze({
      name: "Lamine Yamal",
      overall: 85,
      potential: "88-95",
      annotations: "<b>Ótimo</b><script>alert(1)</script>",
    });
    expect(() => assertValidAcademyPlayerInput(academyPayload)).not.toThrow();
    expect(academyPayload.annotations).toBe(
      "<b>Ótimo</b><script>alert(1)</script>",
    );
    expect(() =>
      assertValidAcademyPlayerInput({ name: "Teste", potential: "95-80" }),
    ).toThrow();
  });
});
