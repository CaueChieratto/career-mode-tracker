const toOpaqueHex = (color: string | undefined, fallback: string): string => {
  if (typeof color !== "string") return fallback;
  const trimmed = color.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed;
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    const [, r, g, b] = trimmed.split("");
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return fallback;
};

const darkenHex = (hex: string, factor = 0.55): string => {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return "#071b3b";
  const r = Math.round(parseInt(clean.slice(0, 2), 16) * factor);
  const g = Math.round(parseInt(clean.slice(2, 4), 16) * factor);
  const b = Math.round(parseInt(clean.slice(4, 6), 16) * factor);
  return `#${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${b.toString(16).padStart(2, "0")}`;
};

const getHexLuminance = (hex: string): number => {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return 0;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return 0.299 * r + 0.587 * g + 0.114 * b;
};

const pickDarkSafeColor = (
  candidate: string | undefined,
  fallback: string,
): string => {
  if (!candidate) return fallback;
  const hex = toOpaqueHex(candidate, fallback);
  return getHexLuminance(hex) > 175 ? darkenHex(hex, 0.48) : hex;
};

const mixHex = (hexA: string, hexB: string, ratio = 0.5): string => {
  const a = hexA.replace("#", "");
  const b = hexB.replace("#", "");
  if (a.length !== 6 || b.length !== 6) return hexA;
  const mixChannel = (offset: number) => {
    const ca = parseInt(a.slice(offset, offset + 2), 16);
    const cb = parseInt(b.slice(offset, offset + 2), 16);
    return Math.round(ca + (cb - ca) * ratio)
      .toString(16)
      .padStart(2, "0");
  };
  return `#${mixChannel(0)}${mixChannel(2)}${mixChannel(4)}`;
};

/**
 * Constrói o fundo gradiente esfumaçado 100% opaco combinando a cor primária
 * selecionada pelo usuário (à esquerda) e a cor secundária do clube (à direita).
 */
export const buildClubHeaderGradient = (
  colorsTeams: string[] | undefined,
  clubColor: string,
  darkClubColor: string,
  selectedColor?: string,
): { backgroundColor: string; backgroundImage: string } => {
  const selectedRawHex = toOpaqueHex(
    selectedColor || darkClubColor,
    "#071b3b",
  );
  const fallbackSecondary = toOpaqueHex(clubColor, "#9b003e");
  const teamColors = colorsTeams ?? [];

  const leftColor = pickDarkSafeColor(selectedRawHex, "#071b3b");

  const otherColors = teamColors.filter(
    (c) => toOpaqueHex(c, "").toLowerCase() !== selectedRawHex.toLowerCase(),
  );
  const secondaryCandidate =
    otherColors.find((c) => getHexLuminance(toOpaqueHex(c, "")) <= 175) ??
    otherColors[0];

  const rightColor = secondaryCandidate
    ? pickDarkSafeColor(secondaryCandidate, fallbackSecondary)
    : darkenHex(leftColor, 0.56);

  const safeRight =
    rightColor.toLowerCase() === leftColor.toLowerCase()
      ? darkenHex(leftColor, 0.56)
      : rightColor;

  const midSmoke = darkenHex(mixHex(leftColor, safeRight, 0.5), 0.86);

  return {
    backgroundColor: leftColor,
    backgroundImage: [
      "radial-gradient(ellipse at 18% 15%, rgba(255, 255, 255, 0.08) 0%, transparent 55%)",
      "linear-gradient(180deg, rgba(0, 0, 0, 0.04) 0%, rgba(0, 0, 0, 0.34) 100%)",
      `linear-gradient(125deg, ${leftColor} 0%, ${midSmoke} 52%, ${safeRight} 100%)`,
    ].join(", "),
  };
};
