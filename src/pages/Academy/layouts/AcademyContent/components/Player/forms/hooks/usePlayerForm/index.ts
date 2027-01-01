import { useState, useEffect } from "react";
import { PlayerDataPayload } from "../../types/PlayerDataPayload";
import { PlayerFormTexts } from "../../types/PlayerFormTexts";
import { usePositionSelection } from "../usePositionSelection";
import { getFormRows } from "../../utils/getFormRows";
import { getFormattedArrivalDate } from "../../utils/getFormattedArrivalDate";
import { AcademyPlayersHistory } from "../../../../../../../../../common/interfaces/AcademyData";
import { useAsyncForm } from "../../../../../hooks/useAsyncForm";
import { useAcademyContext } from "../../../../../../contexts/AcademyContext/hooks/useAcademyContext";
import { isEuropeanSeason } from "../../../../../utils/isEuropeanSeason";
import { getSeasonMonthWeight } from "../../../components/PlayerDevelopment/utils/getSeasonMonthWeight";
import { calculatePlayerAge } from "../../../../../../../../../common/utils/calculatePlayerAge";
import { getSeasonStartYear } from "../../../../../../../../../common/utils/Date";
import { toast, markErrorAsNotified } from "../../../../../../../../../common/services/ToastService";
import {
  validateEntityName,
  validateFullDate,
  validateIntegerRange,
  validateRangePair,
  validateShortDate,
} from "../../../../../../../../../common/validators";

type UsePlayerFormProps = {
  texts: PlayerFormTexts;
  onSubmitData: (data: PlayerDataPayload) => Promise<void>;
  initialData?: Partial<PlayerDataPayload> & {
    evolutionHistory?: AcademyPlayersHistory[];
  };
  isEvolution?: boolean;
  editingAttribute?: string;
};

export const usePlayerForm = ({
  texts,
  onSubmitData,
  initialData,
  isEvolution,
  editingAttribute,
}: UsePlayerFormProps) => {
  const { career, seasonNumber } = useAcademyContext();

  const [nationality, setNationality] = useState<string>(
    initialData?.nationality || "",
  );

  const {
    sectorsList,
    sector,
    setSector,
    availablePositions,
    position,
    setPosition,
  } = usePositionSelection(initialData?.sector, initialData?.position);

  const initialSector = initialData?.sector;
  const initialPosition = initialData?.position;

  useEffect(() => {
    if (initialSector) setSector(initialSector);
    if (initialPosition) setPosition(initialPosition);
  }, [initialSector, initialPosition, setSector, setPosition]);

  const parsePlayerData = (formData: FormData): Partial<PlayerDataPayload> => {
    const playerData: Partial<PlayerDataPayload> = {};

    const nameValue = formData.get("name")?.toString().trim() ?? "";
    if (nameValue !== "") {
      playerData.name = nameValue;
    } else if (initialData?.name) {
      playerData.name = initialData.name;
    }

    if (formData.has("nationality"))
      playerData.nationality = formData.get("nationality") as string;

    const birthDateRaw = formData.get("birthDate") as string | null;
    const birthDate = birthDateRaw ? birthDateRaw.trim() : "";
    if (birthDate) {
      playerData.birthDate = birthDate;
    } else if (initialData?.birthDate) {
      playerData.birthDate = initialData.birthDate;
    }

    const currentSeason = career?.clubData?.find(
      (s) => s.seasonNumber === seasonNumber,
    );

    const calculatedAge = calculatePlayerAge(
      playerData.birthDate,
      career?.createdAt,
      seasonNumber || 1,
      career?.nation,
      currentSeason?.matches,
    );

    if (calculatedAge > 0) {
      playerData.age = calculatedAge;
    } else if (formData.has("age")) {
      playerData.age = Number(formData.get("age"));
    } else if (initialData?.age) {
      playerData.age = initialData.age;
    } else {
      playerData.age = 0;
    }

    const shirtValue = formData.get("shirtNumber")?.toString().trim() ?? "";
    if (shirtValue !== "") {
      playerData.shirtNumber = Number(shirtValue);
    } else if (initialData?.shirtNumber !== undefined) {
      playerData.shirtNumber = initialData.shirtNumber;
    }

    const heightValue = formData.get("height")?.toString().trim() ?? "";
    if (heightValue !== "") {
      playerData.height = Number(heightValue);
    } else if (initialData?.height !== undefined) {
      playerData.height = initialData.height;
    }

    const weightValue = formData.get("weight")?.toString().trim() ?? "";
    if (weightValue !== "") {
      playerData.weight = Number(weightValue);
    } else if (initialData?.weight !== undefined) {
      playerData.weight = initialData.weight;
    }

    if (formData.has("sector"))
      playerData.sector = formData.get("sector") as string;
    if (formData.has("position"))
      playerData.position = formData.get("position") as string;

    const overallValue = formData.get("overall")?.toString().trim() ?? "";
    if (overallValue !== "") {
      playerData.overall = Number(overallValue);
    } else if (initialData?.overall !== undefined) {
      playerData.overall = initialData.overall;
    }

    const potentialValue = formData.get("potential")?.toString().trim() ?? "";
    if (potentialValue !== "") {
      playerData.potential = potentialValue;
    } else if (initialData?.potential) {
      playerData.potential = initialData.potential;
    }
    if (formData.has("annotations"))
      playerData.annotations = (formData.get("annotations") as string) || "";
    const arrivalValue = formData.get("arrivalDate")?.toString().trim() ?? "";
    if (arrivalValue !== "") {
      playerData.arrivalDate = arrivalValue;
    } else if (initialData?.arrivalDate) {
      playerData.arrivalDate = initialData.arrivalDate;
    }

    const evolutionValue =
      formData.get("evolutionDate")?.toString().trim() ?? "";
    if (evolutionValue !== "") {
      playerData.evolutionDate = evolutionValue;
    } else if (initialData?.evolutionDate) {
      playerData.evolutionDate = initialData.evolutionDate;
    }

    return playerData;
  };

  const handleCustomSubmit = async (parsedData: Partial<PlayerDataPayload>) => {
    const fail = (msg: string): never => {
      toast.warning(msg);
      throw markErrorAsNotified(new Error(msg));
    };

    if (parsedData.name !== undefined) {
      const nameRes = validateEntityName(parsedData.name, texts.nameLabel, {
        required: !isEvolution && !editingAttribute,
      });
      if (!nameRes.valid) fail(nameRes.error!);
    }

    if (parsedData.overall !== undefined) {
      const ovrRes = validateIntegerRange(parsedData.overall, texts.overallLabel, {
        min: 30,
        max: 99,
      });
      if (!ovrRes.valid) fail(ovrRes.error!);
    }

    if (
      parsedData.potential !== undefined &&
      parsedData.potential !== "" &&
      (!initialData?.potential ||
        String(parsedData.potential) !== String(initialData.potential))
    ) {
      const potRes = validateRangePair(
        String(parsedData.potential),
        texts.potentialLabel,
        { min: 1, max: 99 },
      );
      if (!potRes.valid) fail(potRes.error!);
    }

    if (parsedData.height !== undefined) {
      const hRes = validateIntegerRange(parsedData.height, texts.heightLabel, {
        min: 100,
        max: 999,
      });
      if (!hRes.valid) fail(hRes.error!);
    }

    if (parsedData.weight !== undefined) {
      const wRes = validateIntegerRange(parsedData.weight, texts.weightLabel, {
        min: 1,
        max: 99,
      });
      if (!wRes.valid) fail(wRes.error!);
    }

    if (parsedData.shirtNumber !== undefined) {
      const sRes = validateIntegerRange(
        parsedData.shirtNumber,
        texts.shirtNumberLabel || "Numeração",
        { min: 1, max: 99 },
      );
      if (!sRes.valid) fail(sRes.error!);
    }

    if (parsedData.birthDate) {
      const bRes = validateFullDate(parsedData.birthDate, {
        label: texts.birthDateLabel || "Data de Nascimento",
      });
      if (!bRes.valid) fail(bRes.error!);
    }

    if (
      parsedData.arrivalDate &&
      /^\d{2}\/\d{2}$/.test(parsedData.arrivalDate)
    ) {
      const aRes = validateShortDate(parsedData.arrivalDate, {
        label: texts.arrivalDateLabel,
      });
      if (!aRes.valid) fail(aRes.error!);
    }

    if (parsedData.evolutionDate) {
      const eRes = validateShortDate(parsedData.evolutionDate, {
        label: texts.evolutionDateLabel,
      });
      if (!eRes.valid) fail(eRes.error!);
    }

    const hasRecruitmentThisSeason = initialData?.evolutionHistory?.some(
      (event) =>
        event.description === "Jogador recrutado para a categoria de base.",
    );

    if (
      isEvolution &&
      hasRecruitmentThisSeason &&
      parsedData.evolutionDate &&
      initialData?.arrivalDate
    ) {
      const arrDateStr = getFormattedArrivalDate(initialData.arrivalDate);
      const evDateStr = parsedData.evolutionDate;

      if (arrDateStr.length === 5 && evDateStr.length === 5) {
        const [arrDay, arrMonth] = arrDateStr.split("/").map(Number);
        const [evDay, evMonth] = evDateStr.split("/").map(Number);

        const isEurope = isEuropeanSeason(career);
        const arrWeight = getSeasonMonthWeight(arrMonth, isEurope);
        const evWeight = getSeasonMonthWeight(evMonth, isEurope);

        if (
          evWeight < arrWeight ||
          (evWeight === arrWeight && evDay < arrDay)
        ) {
          toast.warning(
            `A data da evolução não pode ser anterior à data de chegada (${arrDateStr}).`,
          );
          throw markErrorAsNotified(new Error("Invalid evolution date"));
        }
      }
    }

    await onSubmitData(parsedData as PlayerDataPayload);
  };

  const { isLoading, submit } = useAsyncForm<Partial<PlayerDataPayload>>(
    handleCustomSubmit,
    parsePlayerData,
  );

  const seasonStartYear = career?.createdAt
    ? getSeasonStartYear(career.createdAt, Math.max(1, seasonNumber || 1))
    : undefined;

  const formRows = getFormRows({
    texts,
    initialData,
    sectorsList,
    availablePositions,
    sector,
    position,
    setSector,
    setPosition,
    isEvolution,
    nationality,
    setNationality,
    editingAttribute,
    seasonStartYear,
  });

  return { isLoading, sector, position, submit, formRows };
};
