import { LuSun } from "react-icons/lu";
import Styles from "./BottomMenu.module.css";
import { FiLogOut, FiMoon } from "react-icons/fi";
import { BsQuestionCircle } from "react-icons/bs";
import { useTheme } from "../../contexts/LightThemeContext";
import { matchPath, useLocation, useNavigate, useParams } from "react-router-dom";
import { FaPeopleArrows } from "react-icons/fa";
import { IoColorPalette } from "react-icons/io5";
import { useOptionalAuth } from "../../common/contexts/AuthContext";
import { AuthService } from "../../common/services/Auth/AuthService";
import { toast } from "../../common/services/ToastService";

type BottomMenuProps = {
  noHavePlayers?: boolean;
  changeClubColor?: () => void;
  playerId?: string;
  careerId?: string;
};

const BottomMenu = ({
  noHavePlayers,
  changeClubColor,
  playerId: propPlayerId,
  careerId: propCareerId,
}: BottomMenuProps) => {
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const authState = useOptionalAuth();
  const {
    careerId: paramCareerId,
    seasonId,
    playerId: paramPlayerId,
  } = useParams();
  const location = useLocation();

  const effectivePlayerId = propPlayerId ?? paramPlayerId;
  const effectiveCareerId = propCareerId ?? paramCareerId;
  const isCareersPageRoute = Boolean(
    matchPath({ path: "/CareersPage", end: true }, location.pathname),
  );

  const compareClick = () => {
    if (!effectiveCareerId) return;

    if (effectivePlayerId) {
      navigate(
        `/Career/${effectiveCareerId}/Geral/Player/${effectivePlayerId}/Compare`,
      );
    } else if (location.pathname.includes("/Geral")) {
      navigate(`/Career/${effectiveCareerId}/Geral/Compare`);
    } else if (seasonId) {
      navigate(`/Career/${effectiveCareerId}/Season/${seasonId}/Compare`);
    }
  };

  const handleLogout = async () => {
    try {
      await AuthService.logout();
      navigate("/", { replace: true });
    } catch {
      toast.error("Não foi possível encerrar a sessão. Tente novamente.");
    }
  };

  return (
    <div className={Styles.background}>
      <nav className={Styles.container} aria-label="Menu inferior">
        <button
          type="button"
          className={Styles.iconButton}
          onClick={toggleTheme}
          aria-label={
            theme === "light" ? "Ativar modo escuro" : "Ativar modo claro"
          }
          title={theme === "light" ? "Ativar modo escuro" : "Ativar modo claro"}
        >
          {theme === "light" ? (
            <LuSun size={30} aria-hidden="true" />
          ) : (
            <FiMoon size={30} aria-hidden="true" />
          )}
        </button>

        {!noHavePlayers && (
          <button
            type="button"
            className={Styles.iconButton}
            onClick={compareClick}
            aria-label="Comparar jogadores"
            title="Comparar jogadores"
          >
            <FaPeopleArrows size={30} aria-hidden="true" />
          </button>
        )}

        {changeClubColor && (
          <button
            type="button"
            className={Styles.iconButton}
            onClick={changeClubColor}
            aria-label="Alterar cor do clube"
            title="Alterar cor do clube"
          >
            <IoColorPalette size={30} aria-hidden="true" />
          </button>
        )}

        <button
          type="button"
          className={Styles.iconButton}
          onClick={() => navigate("/tutorial")}
          aria-label="Abrir tutorial"
          title="Abrir tutorial"
        >
          <BsQuestionCircle size={30} aria-hidden="true" />
        </button>

        {authState?.isAuthenticated && isCareersPageRoute && (
          <button
            type="button"
            className={Styles.iconButton}
            onClick={handleLogout}
            aria-label="Sair da conta"
            title="Sair da conta"
          >
            <FiLogOut size={28} aria-hidden="true" />
          </button>
        )}
      </nav>
    </div>
  );
};

export default BottomMenu;
