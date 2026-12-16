import { useRef, useEffect } from "react";
import { useSeasonTheme } from "../../common/hooks/Seasons/UseSeasonTheme";
import Styles from "./Navbar.module.css";

type NavbarProps = {
  save?: () => void;
  options: string[];
  activeOption: number;
  onOptionClick: (index: number) => void;
  stickyTop?: number | string;
};

const Navbar = ({
  save,
  options,
  activeOption,
  onOptionClick,
  stickyTop,
}: NavbarProps) => {
  const { activeStyle } = useSeasonTheme();

  const navRef = useRef<HTMLElement | null>(null);
  const optionRefs = useRef<(HTMLDivElement | null)[]>([]);

  useEffect(() => {
    const nav = navRef.current;
    const activeEl = optionRefs.current[activeOption];
    if (!nav || !activeEl) return;

    const navRect = nav.getBoundingClientRect();
    const activeRect = activeEl.getBoundingClientRect();
    const delta =
      activeRect.left - navRect.left - (navRect.width - activeRect.width) / 2;
    const targetLeft = nav.scrollLeft + delta;
    const maxScrollLeft = Math.max(0, nav.scrollWidth - nav.clientWidth);
    const clampedLeft = Math.max(0, Math.min(maxScrollLeft, targetLeft));

    if (typeof nav.scrollTo === "function") {
      nav.scrollTo({
        left: clampedLeft,
        behavior: "smooth",
      });
    } else {
      nav.scrollLeft = clampedLeft;
    }
  }, [activeOption]);

  return (
    <nav
      ref={navRef}
      className={!save ? Styles.nav : Styles.nav_title}
      style={stickyTop !== undefined ? { top: stickyTop } : undefined}
    >
      {options.map((optionText, index) => (
        <div
          key={index}
          ref={(el) => {
            optionRefs.current[index] = el;
          }}
          className={!save ? Styles.options : Styles.option_title}
          style={activeOption === index ? activeStyle : {}}
          onClick={() => (!save ? onOptionClick(index) : save())}
        >
          {optionText}
        </div>
      ))}
    </nav>
  );
};

export default Navbar;
