import { clearGettersCache } from "../../helpers/Getters";
import { FootballDataService } from "../FootballDataService";
import { NavigationSessionStore } from "../NavigationSessionStore";
import { ServiceClubBadges } from "../ServiceClubBadges";
import { ServiceFinance } from "../ServiceFinance";
import { AcademyService } from "../../../pages/Academy/layouts/AcademyContent/services/AcademyService";

export const LEGACY_IS_LOGGED_IN_KEY = "isLoggedIn";

/**
 * Limpa caches e estados privados em memória associados à sessão autenticada,
 * preservando preferências visuais persistidas como o tema.
 */
export function clearSessionCaches(): void {
  clearGettersCache();
  ServiceClubBadges.clearCache();
  ServiceFinance.clearCache();
  FootballDataService.clearCache();
  NavigationSessionStore.clearAll();
  AcademyService.clearCache();
  try {
    localStorage.removeItem(LEGACY_IS_LOGGED_IN_KEY);
  } catch {
    // Ignora indisponibilidade de storage em ambientes restritos
  }
}
