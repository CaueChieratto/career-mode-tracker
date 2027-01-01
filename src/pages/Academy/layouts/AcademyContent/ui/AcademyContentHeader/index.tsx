import { useLocation, useNavigate } from "react-router-dom";
import { Buttons } from "../../../../../../common/elements/Buttons";
import Styles from "./AcademyContentHeader.module.css";
import { useAcademyContext } from "../../../contexts/AcademyContext/hooks/useAcademyContext";

type AcademyContentHeaderProps = {
  darkClubColor: string;
  clubColor: string;
};

export const AcademyContentHeader = ({
  clubColor,
  darkClubColor,
}: AcademyContentHeaderProps) => {
  const navigate = useNavigate();
  const location = useLocation();
  const { career, isFocusedViewActive, back, isGeral, seasonId, seasonNumber } =
    useAcademyContext();

  const handleBack = () => {
    if (isFocusedViewActive) {
      back();
      return;
    }

    try {
      localStorage.removeItem(`@academy_viewState_${career.id}`);
    } catch {
      // Ignore storage unavailability
    }

    const returnTo = (
      location.state as { returnTo?: string } | null
    )?.returnTo;
    const historyIdx =
      typeof window !== "undefined"
        ? (window.history.state as { idx?: number } | null)?.idx
        : undefined;
    const hasHistoryBack =
      typeof historyIdx === "number"
        ? historyIdx > 0
        : typeof window !== "undefined" && window.history.length > 1;

    if (hasHistoryBack && location.key !== "default") {
      navigate(-1);
      return;
    }

    const fallbackPath =
      !isGeral && seasonId && seasonId !== "geral"
        ? `/Career/${career.id}/Season/${seasonId}`
        : "/CareersPage";

    navigate(returnTo || fallbackPath, {
      replace: true,
      ...(!returnTo && fallbackPath === "/CareersPage"
        ? { state: { addSeasonsCareerId: career.id } }
        : {}),
    });
  };

  return (
    <header className={Styles.header}>
      <div className={Styles.headerTitles}>
        <h1>{career.clubName}</h1>
        <p>
          {career.academy!.name} • {isGeral ? "GERAL" : `T${seasonNumber}`}
        </p>
      </div>
      <Buttons.BackCareerPage
        goBack={handleBack}
        darkClubColor={darkClubColor}
        clubColor={clubColor}
      />
    </header>
  );
};
