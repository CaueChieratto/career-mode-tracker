import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

const rootDir = path.resolve(__dirname, "../..");

describe("Fase D28 — Resolução de Tipos vite/client e vitest/globals em tsconfig.test.json", () => {
  it("mantém os arquivos físicos de declaração e exports configurados em node_modules", () => {
    expect(existsSync(path.join(rootDir, "node_modules/vite/client.d.ts"))).toBe(true);
    expect(existsSync(path.join(rootDir, "node_modules/vitest/globals.d.ts"))).toBe(true);
    expect(existsSync(path.join(rootDir, "node_modules/@types/node/index.d.ts"))).toBe(true);
  });

  it("resolve vitest/globals, node e vite/client via moduleResolution bundler sem erros em tsconfig.test.json", () => {
    const configPath = path.join(rootDir, "tsconfig.test.json");
    const cfg = ts.readConfigFile(configPath, ts.sys.readFile);
    expect(cfg.error).toBeUndefined();

    const parsed = ts.parseJsonConfigFileContent(
      cfg.config,
      ts.sys,
      rootDir,
      undefined,
      configPath,
    );
    expect(parsed.errors).toEqual([]);
    expect(parsed.options.types).toEqual(["vitest/globals", "node", "vite/client"]);

    const host = ts.createCompilerHost(parsed.options);
    const containingFile = path.join(rootDir, "__type_probe__.ts");

    const vitestGlobals = ts.resolveTypeReferenceDirective(
      "vitest/globals",
      containingFile,
      parsed.options,
      host,
    ).resolvedTypeReferenceDirective;
    expect(vitestGlobals?.resolvedFileName?.replace(/\\/g, "/")).toMatch(
      /\/node_modules\/vitest\/globals\.d\.ts$/,
    );

    const viteClient = ts.resolveTypeReferenceDirective(
      "vite/client",
      containingFile,
      parsed.options,
      host,
    ).resolvedTypeReferenceDirective;
    expect(viteClient?.resolvedFileName?.replace(/\\/g, "/")).toMatch(
      /\/node_modules\/vite\/client\.d\.ts$/,
    );

    const nodeTypes = ts.resolveTypeReferenceDirective(
      "node",
      containingFile,
      parsed.options,
      host,
    ).resolvedTypeReferenceDirective;
    expect(nodeTypes?.resolvedFileName?.replace(/\\/g, "/")).toMatch(
      /\/node_modules\/@types\/node\/.+\.d\.ts$/,
    );
  });

  it("mantém APIs globais do Vitest e tipos do Vite disponíveis em tempo de tipo", () => {
    // Tipos globais injetados por vitest/globals em tsconfig.test.json (sem import explícito)
    type GlobalSuite = typeof suite;
    type GlobalTest = typeof test;
    type GlobalVi = typeof vi;
    type GlobalBeforeAll = typeof beforeAll;
    const hasGlobalTypes: [
      GlobalSuite | null,
      GlobalTest | null,
      GlobalVi | null,
      GlobalBeforeAll | null,
    ] = [null, null, null, null];
    expect(hasGlobalTypes).toHaveLength(4);

    // Tipos do Vite injetados por vite/client e src/vite-env.d.ts
    const viteMode: ImportMeta["env"]["MODE"] = import.meta.env.MODE;
    expect(typeof viteMode).toBe("string");
  });
});
