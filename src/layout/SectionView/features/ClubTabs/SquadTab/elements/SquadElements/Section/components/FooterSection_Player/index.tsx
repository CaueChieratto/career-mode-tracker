import { useContext } from "react";
import Styles from "./FooterSection_Player.module.css";
import Data from "../../Section.module.css";
import { formatDisplayValue } from "../../../../../../../../../../common/utils/FormatValue";
import { getVisualContract } from "./utils/getVisualContract";
import { Match } from "../../../../../../../../../../common/interfaces/Match";
import { SeasonThemeContext } from "../../../../../../../../../../contexts/SeasonThemeContext";
import { getContinentByCountry } from "../../../../../../../../../../common/utils/league";

type FooterSection_PlayerProps = {
  playerValue?: number;
  salary?: number;
  contractTime?: number;
  matches?: Match[];
  latestFinishedMatchDate?: string | null;
  currency?: string;
  careerNation?: string;
  isEuropean?: boolean;
  arrivalDate?: string | Date | null;
};

const FooterSection_Player = ({
  playerValue,
  salary,
  contractTime,
  matches,
  latestFinishedMatchDate,
  currency: propCurrency,
  careerNation: propCareerNation,
  isEuropean: propIsEuropean,
  arrivalDate,
}: FooterSection_PlayerProps) => {
  const seasonTheme = useContext(SeasonThemeContext);
  const effectiveCurrency = propCurrency ?? seasonTheme?.career?.currency;
  const effectiveNation = propCareerNation ?? seasonTheme?.career?.nation;
  const isEurope =
    typeof propIsEuropean === "boolean"
      ? propIsEuropean
      : effectiveNation
      ? getContinentByCountry(effectiveNation) === "Europa"
      : true;

  if (!playerValue && !salary && !contractTime) {
    return null;
  }

  const matchSource = matches ?? latestFinishedMatchDate ?? null;

  return (
    <footer className={Styles.player_contract}>
      <div className={Styles.contract_col}>
        <span className={Styles.contract_label}>Valor de Mercado</span>
        <h3 className={`${Data.data_title} ${Styles.contract_value}`}>
          {playerValue !== undefined
            ? formatDisplayValue(playerValue, effectiveCurrency)
            : "—"}
        </h3>
      </div>
      <div className={Styles.contract_col}>
        <span className={Styles.contract_label}>Salário Semanal</span>
        <h3 className={`${Data.data_title} ${Styles.contract_value}`}>
          {salary !== undefined
            ? formatDisplayValue(salary, effectiveCurrency)
            : "—"}
        </h3>
      </div>
      <div className={`${Styles.contract_col} ${Styles.contract_col_right}`}>
        <span className={Styles.contract_label}>Tempo Contrato</span>
        <div className={`${Data.data_title} ${Styles.contract_value}`}>
          {contractTime !== undefined
            ? getVisualContract(contractTime, matchSource, isEurope, arrivalDate)
            : "—"}
        </div>
      </div>
    </footer>
  );
};

export default FooterSection_Player;
