import fs from "node:fs";
import path from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createServer, loadEnv, type Plugin, type ViteDevServer } from "vite";

const API_ROUTE_MAP: Readonly<Record<string, string>> = {
  "/api/cleanup-failed-badge-upload": "api/cleanup-failed-badge-upload.ts",
  "/api/confirm-badge-persistence": "api/confirm-badge-persistence.ts",
  "/api/delete-career": "api/delete-career.ts",
  "/api/football-data-catalog": "api/football-data-catalog.ts",
  "/api/reactivate-exhausted-badges": "api/reactivate-exhausted-badges.ts",
  "/api/reconcile-pending-badges": "api/reconcile-pending-badges.ts",
  "/api/shared-club-catalog": "api/shared-club-catalog.ts",
  "/api/upload-badge-image": "api/upload-badge-image.ts",
  "/api/cron/reconcile-badges": "api/cron/reconcile-badges.ts",
};

const MAX_LOCAL_BODY_BYTES = 6 * 1024 * 1024;
const HTTP_METHODS = ["OPTIONS", "GET", "POST", "PUT", "PATCH", "DELETE"] as const;

type WebRouteHandler = (request: Request) => Response | Promise<Response>;
type LoadedRouteModule = Partial<Record<string, WebRouteHandler>>;

export function normalizeApiPathname(urlPath: string): string {
  const withoutQuery = urlPath.split("?")[0] || "/";
  const trimmed = withoutQuery.replace(/\/+$/, "");
  return trimmed || "/";
}

export function resolveApiRouteFile(pathname: string): string | null {
  const normalized = normalizeApiPathname(pathname);
  return API_ROUTE_MAP[normalized] ?? null;
}

function parseDotEnvContent(raw: string): Record<string, string> {
  const parsed: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIndex = trimmed.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let value = trimmed.slice(eqIndex + 1).trim();
    if (
      value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'")))
    ) {
      value = value.slice(1, -1);
    }
    parsed[key] = value;
  }
  return parsed;
}

function populateServerEnv(mode: string, rootDir: string): void {
  const loaded = loadEnv(mode, rootDir, "");
  for (const [key, value] of Object.entries(loaded)) {
    if (process.env[key] === undefined && value !== undefined) {
      process.env[key] = value;
    }
  }

  const projectEnvFile = path.resolve(rootDir, ".env.career-mode-tracker-30015");
  if (fs.existsSync(projectEnvFile)) {
    const extra = parseDotEnvContent(fs.readFileSync(projectEnvFile, "utf8"));
    for (const [key, value] of Object.entries(extra)) {
      if (process.env[key] === undefined) {
        process.env[key] = value;
      }
    }
  }

  const isVercelRuntime =
    process.env.VERCEL === "1" ||
    process.env.VERCEL_ENV === "production" ||
    process.env.VERCEL_ENV === "preview";

  if (!isVercelRuntime) {
    const isEmulatorMode =
      mode === "emulator" ||
      loaded.VITE_USE_FIREBASE_EMULATOR === "true" ||
      process.env.VITE_USE_FIREBASE_EMULATOR === "true";

    if (isEmulatorMode) {
      process.env.GCLOUD_PROJECT ??= "demo-career-tracker-integration";
      process.env.FIRESTORE_EMULATOR_HOST ??= "127.0.0.1:8089";
      process.env.FIREBASE_AUTH_EMULATOR_HOST ??= "127.0.0.1:9098";
      process.env.TEST_EMULATOR_ENABLED ??= "1";
    } else if (
      process.env.FIREBASE_PROJECT_ID === undefined &&
      loaded.VITE_FIREBASE_PROJECT_ID?.trim()
    ) {
      process.env.FIREBASE_PROJECT_ID = loaded.VITE_FIREBASE_PROJECT_ID.trim();
    }

    if (
      process.env.SHARED_CATALOG_UID === undefined &&
      loaded.VITE_SPECIAL_USER_ID?.trim()
    ) {
      process.env.SHARED_CATALOG_UID = loaded.VITE_SPECIAL_USER_ID.trim();
    }

    if (
      process.env.CLOUDINARY_CLOUD_NAME === undefined &&
      loaded.VITE_CLOUDINARY_CLOUD_NAME?.trim()
    ) {
      process.env.CLOUDINARY_CLOUD_NAME = loaded.VITE_CLOUDINARY_CLOUD_NAME.trim();
    }
  }
}

async function readNodeRequestBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;

  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.byteLength;
    if (totalBytes > MAX_LOCAL_BODY_BYTES) {
      const err = new Error("Payload excede o limite suportado pelo servidor local.");
      (err as Error & { statusCode?: number }).statusCode = 413;
      throw err;
    }
    chunks.push(buf);
  }

  return chunks.length > 0 ? Buffer.concat(chunks) : Buffer.alloc(0);
}

function toWebHeaders(rawHeaders: IncomingMessage["headers"]): Headers {
  const headers = new Headers();
  for (const [key, value] of Object.entries(rawHeaders)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const item of value) {
        headers.append(key, item);
      }
    } else {
      headers.set(key, value);
    }
  }
  return headers;
}

function sendJsonError(
  res: ServerResponse,
  status: number,
  code: string,
  message: string,
  extraHeaders: Record<string, string> = {},
): void {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  for (const [k, v] of Object.entries(extraHeaders)) {
    res.setHeader(k, v);
  }
  res.end(JSON.stringify({ error: { code, message } }));
}

export function createLocalApiMiddleware(options: {
  rootDir: string;
  loadModule: (filePath: string) => Promise<LoadedRouteModule>;
}) {
  return async (
    req: IncomingMessage,
    res: ServerResponse,
    next: (err?: unknown) => void,
  ): Promise<void> => {
    const rawUrl = req.url || "/";
    const parsedUrl = new URL(rawUrl, `http://${req.headers.host || "localhost"}`);
    const pathname = normalizeApiPathname(parsedUrl.pathname);

    if (pathname !== "/api" && !pathname.startsWith("/api/")) {
      next();
      return;
    }

    const relativeFile = resolveApiRouteFile(pathname);
    if (!relativeFile) {
      sendJsonError(res, 404, "not-found", `Rota API não encontrada: ${pathname}`);
      return;
    }

    try {
      const method = (req.method || "GET").toUpperCase();
      const headers = toWebHeaders(req.headers);
      let body: Uint8Array | undefined;

      if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
        const buf = await readNodeRequestBody(req);
        if (buf.byteLength > 0) {
          body = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
        }
      }

      const webRequest = new Request(parsedUrl.toString(), {
        method,
        headers,
        ...(body
          ? { body: body as unknown as NonNullable<RequestInit["body"]> }
          : {}),
      });

      const modulePath = path.resolve(options.rootDir, relativeFile);
      const routeModule = await options.loadModule(modulePath);
      const handler = routeModule[method];

      if (typeof handler !== "function") {
        const allowed = HTTP_METHODS.filter(
          (candidate) => typeof routeModule[candidate] === "function",
        );
        sendJsonError(
          res,
          405,
          "method-not-allowed",
          `Método HTTP ${method} não suportado neste endpoint.`,
          allowed.length > 0 ? { Allow: allowed.join(", ") } : {},
        );
        return;
      }

      const webResponse = await handler(webRequest);
      res.statusCode = webResponse.status;
      webResponse.headers.forEach((value, key) => {
        res.setHeader(key, value);
      });
      const responseBuffer = Buffer.from(await webResponse.arrayBuffer());
      res.end(responseBuffer);
    } catch (err) {
      const statusCode =
        typeof err === "object" &&
        err !== null &&
        "statusCode" in err &&
        typeof (err as { statusCode?: unknown }).statusCode === "number"
          ? (err as { statusCode: number }).statusCode
          : 500;
      const message =
        err instanceof Error
          ? err.message
          : "Erro interno ao executar rota local da API.";
      if (!res.headersSent) {
        sendJsonError(
          res,
          statusCode,
          statusCode === 413 ? "invalid-argument" : "internal",
          message,
        );
      } else {
        res.end();
      }
    }
  };
}

export function vercelApiDevPlugin(): Plugin {
  let rootDir = process.cwd();
  let previewSsrServerPromise: Promise<ViteDevServer> | null = null;

  return {
    name: "cmt-vercel-api-dev",
    configResolved(config) {
      rootDir = config.root;
      populateServerEnv(config.mode, rootDir);
    },
    configureServer(server) {
      const middleware = createLocalApiMiddleware({
        rootDir,
        loadModule: (filePath) =>
          server.ssrLoadModule(filePath) as Promise<LoadedRouteModule>,
      });

      server.middlewares.use((req, res, next) => {
        void middleware(req, res, next);
      });
    },
    configurePreviewServer(server) {
      const isVercelRuntime =
        process.env.VERCEL === "1" ||
        process.env.VERCEL_ENV === "production" ||
        process.env.VERCEL_ENV === "preview";
      if (!isVercelRuntime && process.env.ALLOWED_ORIGINS === undefined) {
        process.env.ALLOWED_ORIGINS =
          "http://localhost:4173,http://127.0.0.1:4173";
      }

      const getSsrServer = () => {
        if (!previewSsrServerPromise) {
          previewSsrServerPromise = createServer({
            root: rootDir,
            server: { middlewareMode: true, hmr: false },
            appType: "custom",
          });
        }
        return previewSsrServerPromise;
      };

      const middleware = createLocalApiMiddleware({
        rootDir,
        loadModule: async (filePath) => {
          const ssrServer = await getSsrServer();
          return ssrServer.ssrLoadModule(filePath) as Promise<LoadedRouteModule>;
        },
      });

      server.middlewares.use((req, res, next) => {
        void middleware(req, res, next);
      });

      server.httpServer?.once("close", () => {
        if (previewSsrServerPromise) {
          void previewSsrServerPromise.then((s) => s.close());
          previewSsrServerPromise = null;
        }
      });
    },
  };
}
