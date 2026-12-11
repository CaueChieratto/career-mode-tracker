import { normalizeNationForIdentity } from "../../../../../../common/utils/playerIdentity";
import type { PlayerIdentity } from "../../types";

const normalize = (value?: string): string =>
  (value || "").trim().toLowerCase();

export const matchesPlayerIdentity = (
  player: PlayerIdentity,
  referencePlayer: PlayerIdentity,
  careerId?: string,
): boolean => {
  if (
    player.playedWithUs &&
    referencePlayer.playedWithUs &&
    player.playedWithUs === referencePlayer.playedWithUs
  ) {
    return true;
  }
  if (
    player.playedWithUs &&
    referencePlayer.id &&
    player.playedWithUs === referencePlayer.id
  ) {
    return true;
  }
  if (
    referencePlayer.playedWithUs &&
    player.id &&
    referencePlayer.playedWithUs === player.id
  ) {
    return true;
  }

  const nameA = normalize(player.name);
  const nameB = normalize(referencePlayer.name);
  if (!nameA || !nameB || nameA !== nameB) return false;

  const nationA = normalizeNationForIdentity(
    player.nation || player.nationality || "",
    careerId,
  );
  const nationB = normalizeNationForIdentity(
    referencePlayer.nation || referencePlayer.nationality || "",
    careerId,
  );
  return !nationA || !nationB || nationA === nationB;
};

