import { initializeApp } from "firebase/app";
import { getAuth, connectAuthEmulator } from "firebase/auth";
import { getFirestore, connectFirestoreEmulator } from "firebase/firestore";
import type { AppCheck } from "firebase/app-check";

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID,
};

const app = initializeApp(firebaseConfig);

export const auth = getAuth(app);
export const db = getFirestore(app);

export {
  isLocalhostEnvironment,
  shouldConnectEmulator,
  shouldInitializeAppCheck,
} from "./emulatorGuard";
import {
  shouldConnectEmulator,
  shouldInitializeAppCheck,
} from "./emulatorGuard";

const appCheckSiteKey = import.meta.env.VITE_FIREBASE_APPCHECK_SITE_KEY?.trim();
let appCheckInitPromise: Promise<AppCheck | null> | null = null;

if (
  shouldInitializeAppCheck(
    import.meta.env.VITE_USE_FIREBASE_EMULATOR,
    appCheckSiteKey,
  ) &&
  appCheckSiteKey
) {
  appCheckInitPromise = import("firebase/app-check")
    .then(({ initializeAppCheck, ReCaptchaV3Provider }) =>
      initializeAppCheck(app, {
        provider: new ReCaptchaV3Provider(appCheckSiteKey),
        isTokenAutoRefreshEnabled: true,
      }),
    )
    .catch((err) => {
      console.warn("[Firebase] Falha ao inicializar App Check:", err);
      return null;
    });
} else if (
  import.meta.env.PROD &&
  import.meta.env.VITE_USE_FIREBASE_EMULATOR !== "true"
) {
  console.warn(
    "[Firebase] AVISO: VITE_FIREBASE_APPCHECK_SITE_KEY ausente em build de produção. App Check inativo no cliente e não protege chamadas à API.",
  );
}

export async function getFirebaseAppCheckToken(
  forceRefresh = false,
): Promise<string | null> {
  if (!appCheckInitPromise) {
    return null;
  }
  try {
    const appCheck = await appCheckInitPromise;
    if (!appCheck) return null;
    const { getToken } = await import("firebase/app-check");
    const result = await getToken(appCheck, forceRefresh);
    return result?.token?.trim() || null;
  } catch {
    return null;
  }
}

if (
  import.meta.env.VITE_USE_FIREBASE_EMULATOR === "true" &&
  shouldConnectEmulator()
) {
  try {
    connectAuthEmulator(auth, "http://127.0.0.1:9098", {
      disableWarnings: true,
    });
  } catch {
    // Emulator may already be connected during hot module reloading
  }
  try {
    connectFirestoreEmulator(db, "127.0.0.1", 8089);
  } catch {
    // Emulator may already be connected during hot module reloading
  }
}
