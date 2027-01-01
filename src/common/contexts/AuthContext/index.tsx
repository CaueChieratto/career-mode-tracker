import {
  createContext,
  ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { onAuthStateChanged, User } from "firebase/auth";
import { auth } from "../../services/Firebase";
import { clearSessionCaches } from "../../services/Auth/sessionCleanup";

export interface AuthContextValue {
  user: User | null;
  authLoading: boolean;
  isAuthenticated: boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const [user, setUser] = useState<User | null>(() => auth.currentUser ?? null);
  const [authLoading, setAuthLoading] = useState<boolean>(true);
  const prevUidRef = useRef<string | null>(auth.currentUser?.uid ?? null);

  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | undefined;

    try {
      unsubscribe = onAuthStateChanged(
        auth,
        (nextUser) => {
          if (!active) return;
          const nextUid = nextUser?.uid ?? null;
          if (prevUidRef.current !== null && prevUidRef.current !== nextUid) {
            clearSessionCaches();
          }
          prevUidRef.current = nextUid;
          setUser(nextUser);
          setAuthLoading(false);
        },
        () => {
          if (!active) return;
          if (prevUidRef.current !== null) {
            clearSessionCaches();
          }
          prevUidRef.current = null;
          setUser(null);
          setAuthLoading(false);
        },
      );
    } catch {
      setUser(auth.currentUser ?? null);
      setAuthLoading(false);
    }

    return () => {
      active = false;
      unsubscribe?.();
    };
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      authLoading,
      isAuthenticated: Boolean(user),
    }),
    [user, authLoading],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth deve ser utilizado dentro de AuthProvider.");
  }
  return ctx;
}

export function useOptionalAuth(): AuthContextValue | null {
  return useContext(AuthContext);
}
