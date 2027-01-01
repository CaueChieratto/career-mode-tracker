import { Contract } from "../../../../../../../../common/interfaces/playersInfo/contract";
import {
  brasilDatePlaceholderShort,
  getValidDate,
} from "../../../../../../../../common/utils/Date";
import { validateShortDate } from "../../../../../../../../common/validators";

export const isValidShortDate = (str?: string | null): boolean =>
  validateShortDate(str, { required: true }).valid;

export const getContractFormattedDate = (c?: Contract | null): string => {
  const dateVal = c?.dataExit || c?.dataArrival;
  if (dateVal) {
    const parsed = getValidDate(dateVal);
    if (parsed.getTime() !== 0) {
      return brasilDatePlaceholderShort(parsed);
    }
  }
  return "01/07";
};

export const safeScrollToTop = () => {
  if (typeof window === "undefined") return;
  try {
    if (typeof window.scrollTo === "function") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  } catch {
    // ignore in environments without scrollTo support
  }
};
