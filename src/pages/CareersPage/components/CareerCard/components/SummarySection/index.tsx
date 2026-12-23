import { useEffect, useState } from "react";
import Styles from "./SummarySection.module.css";
import { LuEyeClosed } from "react-icons/lu";
import { LuEye } from "react-icons/lu";
import StatsSummary from "../StatsSummary";
import ContainerIcon from "../../../../../../components/ContainerIcon";
import { Career } from "../../../../../../common/interfaces/Career";
import { ensureCareerHydrated } from "../../../../../../common/hooks/Career/UseCareer";

type SummarySectionProps = {
  career: Career;
};

const SummarySection = ({ career }: SummarySectionProps) => {
  const [showStats, setShowStats] = useState(false);
  const [hydrating, setHydrating] = useState(false);
  const trophies = career.trophies;

  const needsHydration = Boolean(
    showStats &&
      career.clubData?.some(
        (s) => !Array.isArray(s.matches) || !Array.isArray(s.players),
      ),
  );

  useEffect(() => {
    if (!showStats || !needsHydration) return;
    let active = true;
    setHydrating(true);
    ensureCareerHydrated(career.id)
      .catch((err) => {
        console.error("Erro ao hidratar resumo da carreira:", err);
      })
      .finally(() => {
        if (active) setHydrating(false);
      });
    return () => {
      active = false;
    };
  }, [showStats, needsHydration, career.id]);

  return (
    <section className={Styles.section}>
      <div className={Styles.wrapper}>
        <div className={Styles.container_section}>
          <h3 className={Styles.h3}>Total de Titulos:</h3>
          <span className={Styles.span}>
            {trophies.reduce(
              (total, trophy) => total + trophy.seasons.length,
              0,
            )}
          </span>
        </div>
        <ContainerIcon
          className={Styles.icon}
          onClick={() => setShowStats(!showStats)}
        >
          {showStats ? <LuEye size={16} /> : <LuEyeClosed size={16} />}
        </ContainerIcon>
      </div>
      {showStats &&
        (hydrating || needsHydration ? (
          <span>Carregando estatísticas...</span>
        ) : (
          <StatsSummary career={career} />
        ))}
    </section>
  );
};

export default SummarySection;
