import { useMemo, useState, useEffect, useCallback } from "react";
import {
  SECTOR_OPTIONS,
  positionOptionsBySector,
  getGroupForPosition,
} from "../../../../../../../../../common/types/Positions";

const LEGACY_SECTOR_MAP: Record<string, string> = {
  Atacantes: "Ataque",
  Meias: "Meia",
  "Meio-Campo": "Meia",
  "Meio-campo": "Meia",
  Defensores: "Defesa",
  Goleiros: "Goleiro",
};

const resolveSector = (sec?: string, pos?: string): string => {
  if (sec) {
    const mapped = LEGACY_SECTOR_MAP[sec] || sec;
    if ((SECTOR_OPTIONS as readonly string[]).includes(mapped)) {
      if (pos) {
        const positionsInSector = positionOptionsBySector[
          mapped as keyof typeof positionOptionsBySector
        ] as readonly string[] | undefined;
        if (positionsInSector && !positionsInSector.includes(pos)) {
          const inferredName = getGroupForPosition(pos)?.name;
          const inferred = inferredName
            ? LEGACY_SECTOR_MAP[inferredName] || inferredName
            : undefined;
          if (
            inferred &&
            (SECTOR_OPTIONS as readonly string[]).includes(inferred)
          ) {
            return inferred;
          }
        }
      }
      return mapped;
    }
  }
  if (pos) {
    const inferredName = getGroupForPosition(pos)?.name;
    const inferred = inferredName
      ? LEGACY_SECTOR_MAP[inferredName] || inferredName
      : undefined;
    if (inferred && (SECTOR_OPTIONS as readonly string[]).includes(inferred)) {
      return inferred;
    }
  }
  return SECTOR_OPTIONS[0];
};

export const usePositionSelection = (
  initialSector?: string,
  initialPosition?: string,
) => {
  const sectorsList = useMemo(() => {
    return [...SECTOR_OPTIONS] as string[];
  }, []);

  const [sector, setSector] = useState<string>(() =>
    resolveSector(initialSector, initialPosition),
  );

  const availablePositions = useMemo<string[]>(() => {
    const norm = resolveSector(sector) as keyof typeof positionOptionsBySector;
    const positions = positionOptionsBySector[norm];
    return positions ? [...positions] : [];
  }, [sector]);

  const [position, setPosition] = useState<string>(initialPosition || "");

  useEffect(() => {
    if (availablePositions.length > 0) {
      setPosition((prevPosition) => {
        if (!prevPosition || !availablePositions.includes(prevPosition)) {
          return availablePositions[0];
        }
        return prevPosition;
      });
    } else {
      setPosition("");
    }
  }, [availablePositions]);

  const handleSetSector = useCallback((newSector: string) => {
    setSector(resolveSector(newSector));
  }, []);

  return {
    sectorsList,
    sector,
    setSector: handleSetSector,
    availablePositions,
    position,
    setPosition,
  };
};
