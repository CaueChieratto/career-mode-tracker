import { ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import Load from "../Load";
import { useAuth } from "../../common/contexts/AuthContext";

interface RequireAuthProps {
  children: ReactNode;
}

/**
 * Protege rotas privadas usando o estado real do Firebase Authentication.
 */
export const RequireAuth = ({ children }: RequireAuthProps) => {
  const { user, authLoading } = useAuth();
  const location = useLocation();

  if (authLoading) {
    return <Load />;
  }

  if (!user) {
    return <Navigate to="/" replace state={{ from: location }} />;
  }

  return <>{children}</>;
};
