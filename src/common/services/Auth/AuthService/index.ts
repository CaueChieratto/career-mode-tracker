import { auth } from "../../Firebase";
import {
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
} from "firebase/auth";
import { clearSessionCaches, LEGACY_IS_LOGGED_IN_KEY } from "../sessionCleanup";

export const AuthService = {
  login: async (email: string, password: string) => {
    const userCredential = await signInWithEmailAndPassword(
      auth,
      email,
      password
    );
    try {
      localStorage.removeItem(LEGACY_IS_LOGGED_IN_KEY);
    } catch {
      // Ignora indisponibilidade de storage
    }

    return userCredential.user;
  },

  register: async (email: string, password: string) => {
    const userCredential = await createUserWithEmailAndPassword(
      auth,
      email,
      password
    );
    try {
      localStorage.removeItem(LEGACY_IS_LOGGED_IN_KEY);
    } catch {
      // Ignora indisponibilidade de storage
    }

    return userCredential.user;
  },

  logout: async (): Promise<void> => {
    try {
      await signOut(auth);
    } finally {
      clearSessionCaches();
    }
  },
};
