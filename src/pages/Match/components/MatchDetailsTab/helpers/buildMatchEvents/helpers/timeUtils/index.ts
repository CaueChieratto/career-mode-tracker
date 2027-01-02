import { Match } from "../../../../../../../../common/interfaces/Match";
import { parseMatchMinute } from "../../../../../../../../common/utils/matchMinute";
import { PeriodKey } from "../../../../types";

export const getEventDetails = (rawTime: number | string, match: Match) => {
  const parsed = parseMatchMinute(rawTime);

  if (parsed && parsed.hasExplicitStoppage) {
    const base = parsed.base;
    const stoppage = parsed.stoppage;
    const isStoppage = stoppage > 0;
    let period: PeriodKey = "1T";
    let displayTime = `${base}'`;
    let sortTime = base;

    if (base <= 45) {
      period = "1T";
      displayTime = isStoppage ? `45' +${stoppage}` : `${base}'`;
      sortTime = base + stoppage * 0.01;
    } else if (base <= 90) {
      period = "2T";
      displayTime = isStoppage ? `90' +${stoppage}` : `${base}'`;
      sortTime = 100 + base + stoppage * 0.01;
    } else if (base <= 105) {
      period = "1ET";
      displayTime = isStoppage ? `105' +${stoppage}` : `${base}'`;
      sortTime = 200 + base + stoppage * 0.01;
    } else {
      period = "2ET";
      displayTime = isStoppage ? `120' +${stoppage}` : `${base}'`;
      sortTime = 300 + base + stoppage * 0.01;
    }

    return {
      period,
      displayTime,
      sortTime,
      isStoppage,
      numericTime: base,
    };
  }

  const t = parsed ? parsed.base : Number(rawTime) || 0;
  let period: PeriodKey = "1T";

  const stoppage1 = match.stoppage1T || 0;
  const stoppage2 = match.stoppage2T || 0;
  const stoppageET1 = match.stoppageET1 || 0;

  if (match.hasExtraTime) {
    if (t > 105 + stoppageET1) {
      period = "2ET";
    } else if (t > 90 + stoppage2) {
      period = "1ET";
    } else if (t > 45 + stoppage1) {
      period = "2T";
    }
  } else {
    if (t > 45 + stoppage1) {
      period = "2T";
    }
  }

  let displayTime = `${t}'`;
  let sortTime = t;
  let isStoppage = false;

  if (period === "1T") {
    if (t > 45) {
      displayTime = `45' +${t - 45}`;
      isStoppage = true;
    }
    sortTime = t;
  } else if (period === "2T") {
    if (t > 90) {
      displayTime = `90' +${t - 90}`;
      isStoppage = true;
    }
    sortTime = 100 + t;
  } else if (period === "1ET") {
    if (t > 105) {
      displayTime = `105' +${t - 105}`;
      isStoppage = true;
    }
    sortTime = 200 + t;
  } else if (period === "2ET") {
    if (t > 120) {
      displayTime = `120' +${t - 120}`;
      isStoppage = true;
    }
    sortTime = 300 + t;
  } else if (period === "PEN") {
    sortTime = 400 + t;
  }

  return { period, displayTime, sortTime, isStoppage, numericTime: t };
};

export const parseGoals = (minutes: (number | string)[], match: Match) => {
  const result: {
    time: number;
    rawTime: number | string;
    period: PeriodKey;
    displayTime: string;
    sortTime: number;
    isStoppage: boolean;
  }[] = [];

  let currentPeriod: PeriodKey = "1T";
  let lastTime = -1;

  const stoppage1 = match.stoppage1T || 0;
  const stoppage2 = match.stoppage2T || 0;
  const stoppageET1 = match.stoppageET1 || 0;

  for (let i = 0; i < minutes.length; i++) {
    const raw = minutes[i];
    const parsed = parseMatchMinute(raw);
    const details = getEventDetails(raw, match);

    if (parsed && parsed.hasExplicitStoppage) {
      result.push({
        time: details.numericTime,
        rawTime: raw,
        period: details.period,
        displayTime: details.displayTime,
        sortTime: details.sortTime,
        isStoppage: details.isStoppage,
      });
      currentPeriod = details.period;
      lastTime = details.numericTime;
      continue;
    }

    const t = details.numericTime;
    if (t < lastTime) {
      if (currentPeriod === "1T") currentPeriod = "2T";
      else if (currentPeriod === "2T") currentPeriod = "1ET";
      else if (currentPeriod === "1ET") currentPeriod = "2ET";
    } else {
      if (currentPeriod === "1T" && t > 45 + stoppage1) currentPeriod = "2T";
      if (currentPeriod === "2T" && t > 90 + stoppage2) currentPeriod = "1ET";
      if (currentPeriod === "1ET" && t > 105 + stoppageET1)
        currentPeriod = "2ET";
    }

    result.push({
      time: t,
      rawTime: raw,
      period: currentPeriod,
      displayTime: details.displayTime,
      sortTime: details.sortTime,
      isStoppage: details.isStoppage,
    });
    lastTime = t;
  }

  return result;
};
