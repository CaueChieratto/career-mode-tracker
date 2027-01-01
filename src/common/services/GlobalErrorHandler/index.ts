import { toast } from "../ToastService";

const DEDUPE_WINDOW_MS = 3000;
let lastNotificationAt = 0;
let lastNotificationKey = "";
let lastReporterAt = 0;
let lastReporterKey = "";
let isRegistered = false;

function shouldNotify(key: string): boolean {
  const now = Date.now();
  if (key === lastNotificationKey && now - lastNotificationAt < DEDUPE_WINDOW_MS) {
    return false;
  }
  lastNotificationKey = key;
  lastNotificationAt = now;
  return true;
}

function isBenignBrowserNoise(message: string): boolean {
  return message.includes("ResizeObserver loop");
}

export interface ObservabilityErrorEvent {
  source: "window.error" | "unhandledrejection" | "react.error_boundary";
  errorName: string;
  area?: string;
}

export type ObservabilityReporter = (event: ObservabilityErrorEvent) => void;

let observabilityReporter: ObservabilityReporter | null = null;

/**
 * Permite registrar um coletor centralizado opcional sem acoplar dependência externa.
 */
export function setGlobalErrorReporter(
  reporter: ObservabilityReporter | null,
): void {
  observabilityReporter = reporter;
  lastReporterAt = 0;
  lastReporterKey = "";
}

function shouldNotifyReporter(errorName: string): boolean {
  const key = `obs:${errorName || "Error"}`;
  const now = Date.now();
  if (key === lastReporterKey && now - lastReporterAt < DEDUPE_WINDOW_MS) {
    return false;
  }
  lastReporterKey = key;
  lastReporterAt = now;
  return true;
}

function emitToReporter(event: ObservabilityErrorEvent): void {
  if (!shouldNotifyReporter(event.errorName)) {
    return;
  }
  try {
    observabilityReporter?.({
      source: event.source,
      errorName: event.errorName || "Error",
      ...(event.area ? { area: event.area } : {}),
    });
  } catch {
    // Falha de telemetria nunca deve interromper o tratamento de erros da UI
  }
}

/**
 * Emite evento de observabilidade deduplicado, sem dados sensíveis e tolerante a falhas.
 */
export function reportObservabilityError(
  event: ObservabilityErrorEvent,
): void {
  emitToReporter(event);
}

/**
 * Registra listeners globais para erros síncronos e rejeições de Promise não tratadas,
 * evitando múltiplos toasts repetidos e vazamento de detalhes internos.
 */
export function registerGlobalErrorHandlers(): () => void {
  if (typeof window === "undefined" || isRegistered) {
    return () => {};
  }

  isRegistered = true;

  const onWindowError = (event: ErrorEvent) => {
    const rawMsg = event?.message || "window-error";
    if (isBenignBrowserNoise(rawMsg)) return;

    const errorName = event.error?.name || "WindowError";
    if (!shouldNotify(`toast:error:${rawMsg}`)) return;

    console.error("Erro global capturado:", errorName);
    emitToReporter({ source: "window.error", errorName });
    toast.error("Ocorreu um erro inesperado. Tente novamente.");
  };

  const onUnhandledRejection = (event: PromiseRejectionEvent) => {
    const reason = event?.reason;
    const rawMsg =
      reason instanceof Error ? reason.message : String(reason ?? "rejection");
    if (isBenignBrowserNoise(rawMsg)) return;

    const errorName = reason instanceof Error ? reason.name : "UnknownRejection";
    if (!shouldNotify(`toast:rejection:${rawMsg}`)) return;

    console.error("Rejeição assíncrona não tratada:", errorName);
    emitToReporter({ source: "unhandledrejection", errorName });
    toast.error("Ocorreu uma falha inesperada. Tente novamente.");
  };

  window.addEventListener("error", onWindowError);
  window.addEventListener("unhandledrejection", onUnhandledRejection);

  return () => {
    isRegistered = false;
    window.removeEventListener("error", onWindowError);
    window.removeEventListener("unhandledrejection", onUnhandledRejection);
  };
}
