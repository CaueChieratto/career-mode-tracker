import { ReactNode, useMemo, useRef } from "react";
import { FaChevronLeft } from "react-icons/fa";
import { ColorsService } from "../../../../common/services/ColorsService";
import { buildClubHeaderGradient } from "../../helpers/buildClubGradient";
import { useHeaderScrollCollapse } from "../../hooks/useHeaderScrollCollapse";
import Styles from "./CollapsibleHeaderShell.module.css";

type CollapsibleHeaderShellProps = {
  careerId?: string;
  colorsTeams?: string[];
  clubColor: string;
  darkClubColor: string;
  contextLabel: string;
  seasonYearLabel?: string;
  onGoBack: () => void;
  compactContent: ReactNode;
  expandedContent: ReactNode;
};

/**
 * Shell padrão do HeaderSeason colapsável no scroll (116px -> 48px) com
 * gradiente dinâmico esfumaçado das cores do clube.
 */
export const CollapsibleHeaderShell = ({
  careerId,
  colorsTeams,
  clubColor,
  darkClubColor,
  contextLabel,
  seasonYearLabel,
  onGoBack,
  compactContent,
  expandedContent,
}: CollapsibleHeaderShellProps) => {
  const headerRef = useRef<HTMLElement>(null);
  useHeaderScrollCollapse(headerRef, true);

  const headerBackground = useMemo(() => {
    const selectedColor =
      (careerId ? ColorsService.getColorSaved(careerId) : null) ||
      colorsTeams?.[0];
    return buildClubHeaderGradient(
      colorsTeams,
      clubColor,
      darkClubColor,
      selectedColor,
    );
  }, [careerId, colorsTeams, clubColor, darkClubColor]);

  return (
    <>
      <div className={Styles.spacer} aria-hidden="true" />
      <header
        ref={headerRef}
        className={Styles.header}
        style={headerBackground}
        data-collapsed="false"
      >
        <div className={Styles.top_bar}>
          <div className={Styles.top_left}>
            <button
              type="button"
              onClick={onGoBack}
              className={Styles.back_button}
            >
              <FaChevronLeft size={11} aria-hidden="true" />
              <span>Voltar</span>
            </button>

            <div className={Styles.compact_slot}>{compactContent}</div>
          </div>

          <div className={Styles.expanded_meta}>
            <span className={Styles.meta_context}>{contextLabel}</span>
            {seasonYearLabel && (
              <>
                <span className={Styles.meta_dot}>•</span>
                <span className={Styles.meta_year}>{seasonYearLabel}</span>
              </>
            )}
          </div>
        </div>

        <div className={Styles.expanded_body}>
          <div className={Styles.expanded_inner}>{expandedContent}</div>
        </div>
      </header>
    </>
  );
};
