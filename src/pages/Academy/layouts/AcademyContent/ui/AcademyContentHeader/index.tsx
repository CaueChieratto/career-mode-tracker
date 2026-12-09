import { useNavigate } from "react-router-dom";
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
  const { career, isFocusedViewActive, back, isGeral, seasonNumber } =
    useAcademyContext();

  const handleBack = () => {
    if (isFocusedViewActive) {
      back();
    } else {
      localStorage.removeItem(`@academy_viewState_${career.id}`);
      navigate(-1);
    }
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
