import { useEffect, useState } from "react";
import { useLocation, useParams } from "react-router-dom";
import NotFoundDisplay from "../../components/NotFoundDisplay";
import Load from "../../components/Load";
import { SeasonThemeProvider } from "../../contexts/SeasonThemeContext";
import { AcademyContent } from "./layouts/AcademyContent";
import { Career } from "../../common/interfaces/Career";
import { useCareers } from "../../common/hooks/Career/UseCareer";

export const Academy = () => {
  const { careerId } = useParams<{ careerId: string }>();
  const location = useLocation();
  const state = location.state as { career?: Career; seasonId?: string } | null;

  const hasStateCareer = Boolean(state?.career);
  const { careers, loading, ensureCareerHydrated, ensureSeasonHydrated } =
    useCareers(!hasStateCareer);
  const [hydrating, setHydrating] = useState(false);

  const career = state?.career || careers.find((c) => c.id === careerId);
  const seasonId = state?.seasonId || "geral";

  const needsHydration = Boolean(
    career?.id &&
      career.clubData?.length &&
      (seasonId === "geral"
        ? career.clubData.some((s) => !Array.isArray(s.academyPlayers))
        : career.clubData.some(
            (s) => s.id === seasonId && !Array.isArray(s.academyPlayers),
          )),
  );

  useEffect(() => {
    if (!career?.id || !needsHydration) return;
    const ensureFn =
      seasonId === "geral"
        ? ensureCareerHydrated
        : ensureSeasonHydrated;
    if (typeof ensureFn !== "function") return;

    let active = true;
    setHydrating(true);
    const task =
      seasonId === "geral"
        ? ensureCareerHydrated!(career.id, { includeAcademy: true })
        : ensureSeasonHydrated!(career.id, seasonId, { includeAcademy: true });
    Promise.resolve(task)
      .catch((err) => {
        console.error("Erro ao hidratar base da carreira:", err);
      })
      .finally(() => {
        if (active) setHydrating(false);
      });
    return () => {
      active = false;
    };
  }, [
    career?.id,
    seasonId,
    needsHydration,
    ensureCareerHydrated,
    ensureSeasonHydrated,
  ]);

  if ((loading && !career) || hydrating) {
    return <Load />;
  }

  if (!career) {
    return <NotFoundDisplay />;
  }

  return (
    <SeasonThemeProvider careerId={career.id} career={career}>
      <AcademyContent career={career} seasonId={seasonId} />
    </SeasonThemeProvider>
  );
};
