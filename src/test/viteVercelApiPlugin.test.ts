// @vitest-environment node
import fs from "node:fs";
import path from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import {
  createLocalApiMiddleware,
  resolveApiRouteFile,
} from "../../scripts/viteVercelApiPlugin";

function makeMockReqRes(options: {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: Buffer;
}) {
  const stream = options.body
    ? Readable.from([options.body])
    : Readable.from([]);
  const req = Object.assign(stream, {
    url: options.url,
    method: options.method ?? "GET",
    headers: options.headers ?? { host: "localhost:5173" },
  }) as unknown as IncomingMessage;

  let statusCode = 200;
  let headersSent = false;
  const responseHeaders: Record<string, string> = {};
  let responseBody = Buffer.alloc(0);

  const res = {
    get statusCode() {
      return statusCode;
    },
    set statusCode(code: number) {
      statusCode = code;
    },
    get headersSent() {
      return headersSent;
    },
    setHeader(key: string, val: string | string[]) {
      responseHeaders[key.toLowerCase()] = Array.isArray(val)
        ? val.join(", ")
        : val;
    },
    end(chunk?: Buffer | string) {
      if (chunk) {
        responseBody = Buffer.isBuffer(chunk)
          ? chunk
          : Buffer.from(chunk, "utf8");
      }
      headersSent = true;
    },
  } as unknown as ServerResponse;

  return {
    req,
    res,
    getResult: () => ({
      statusCode,
      headers: responseHeaders,
      text: responseBody.toString("utf8"),
    }),
  };
}

describe("Vite local Vercel /api/* middleware", () => {
  it("resolve todos os endpoints esperados e não mantém chamadas legadas em src/", () => {
    const expectedRoutes = [
      "/api/cleanup-failed-badge-upload",
      "/api/confirm-badge-persistence",
      "/api/delete-career",
      "/api/football-data-catalog",
      "/api/reactivate-exhausted-badges",
      "/api/reconcile-pending-badges",
      "/api/shared-club-catalog",
      "/api/upload-badge-image",
      "/api/cron/reconcile-badges",
    ];

    for (const route of expectedRoutes) {
      expect(resolveApiRouteFile(route)).toBeTruthy();
      expect(resolveApiRouteFile(`${route}/`)).toBeTruthy();
    }
    expect(resolveApiRouteFile("/api/inexistente")).toBeNull();

    const deleterCode = fs.readFileSync(
      path.resolve(process.cwd(), "src/common/helpers/Deleters/index.ts"),
      "utf8",
    );
    const badgesCode = fs.readFileSync(
      path.resolve(
        process.cwd(),
        "src/common/services/ServiceClubBadges/index.ts",
      ),
      "utf8",
    );
    expect(deleterCode).not.toMatch(/cloudfunctions|httpsCallable/);
    expect(badgesCode).not.toMatch(/cloudfunctions|httpsCallable/);
  });

  it("despacha POST/OPTIONS para handler real sem cair no fallback SPA e retorna 404 JSON para rota inválida", async () => {
    const loadedHandler = vi.fn(async (request: Request) => {
      const payload = (await request.json()) as { ping: string };
      return new Response(
        JSON.stringify({
          pong: payload.ping,
          auth: request.headers.get("authorization"),
          appCheck: request.headers.get("x-firebase-appcheck"),
        }),
        {
          status: 200,
          headers: { "Content-Type": "application/json; charset=utf-8" },
        },
      );
    });

    const middleware = createLocalApiMiddleware({
      rootDir: process.cwd(),
      loadModule: async () => ({
        OPTIONS: () => new Response(null, { status: 204 }),
        POST: loadedHandler,
      }),
    });

    // Rota não-API passa adiante para o Vite
    const next = vi.fn();
    const nonApi = makeMockReqRes({ url: "/CareersPage", method: "GET" });
    await middleware(nonApi.req, nonApi.res, next);
    expect(next).toHaveBeenCalledTimes(1);

    // Rota API inexistente retorna 404 JSON
    const unknownApi = makeMockReqRes({
      url: "/api/desconhecida",
      method: "POST",
    });
    await middleware(unknownApi.req, unknownApi.res, vi.fn());
    expect(unknownApi.getResult().statusCode).toBe(404);
    expect(unknownApi.getResult().text).toContain("not-found");

    // Rota API conhecida executa módulo real preservando payload e método não suportado retorna 405
    const validApi = makeMockReqRes({
      url: "/api/delete-career",
      method: "POST",
      headers: {
        host: "localhost:5173",
        "content-type": "application/json",
        authorization: "Bearer special-user-jwt",
        "x-firebase-appcheck": "appcheck-jwt",
      },
      body: Buffer.from(JSON.stringify({ ping: "fcb" })),
    });
    await middleware(validApi.req, validApi.res, vi.fn());
    expect(loadedHandler).toHaveBeenCalledTimes(1);
    expect(validApi.getResult().statusCode).toBe(200);
    expect(JSON.parse(validApi.getResult().text)).toEqual({
      pong: "fcb",
      auth: "Bearer special-user-jwt",
      appCheck: "appcheck-jwt",
    });

    const unsupportedMethod = makeMockReqRes({
      url: "/api/delete-career",
      method: "DELETE",
    });
    await middleware(unsupportedMethod.req, unsupportedMethod.res, vi.fn());
    expect(unsupportedMethod.getResult().statusCode).toBe(405);
    expect(unsupportedMethod.getResult().headers.allow).toContain("POST");
  });
});
