import { FormEvent } from "react";
import { Career } from "../../../../../common/interfaces/Career";
import { ServiceCareer } from "../../../../../common/services/ServiceCareer";
import { UseCreateCareer } from "../../../../../common/hooks/Career/UseCreateCareer";
import { CloudinaryService } from "../../../../../common/services/CloudinaryService";
import { SaveEditClub } from "../SaveEditClub";
import { convertStringToDate } from "../../helpers/convertStringToDate";
import { CAREER_COUNTRY_OPTIONS } from "../../constants/countryOptions";
import { CareerModalMode } from "../useClubImgAndColor";
import { toast } from "../../../../../common/services/ToastService";
import {
  validateEntityName,
  validateFullDate,
  validateHexColor,
  validateImageFile,
} from "../../../../../common/validators";

export type UseCareerModalActionsProps = {
  mode: CareerModalMode;
  selectedCareer?: Career;
  setSelectedCareer?: React.Dispatch<React.SetStateAction<Career>>;
  closeModal: () => void;
  setIsLoading: React.Dispatch<React.SetStateAction<boolean>>;
  clubName: string;
  nation: string;
  managerName: string;
  createdAt: string;
  primaryColor: string;
  secondaryColor: string;
  file: File | null;
};

export const useCareerModalActions = ({
  mode,
  selectedCareer,
  setSelectedCareer,
  closeModal,
  setIsLoading,
  clubName,
  nation,
  managerName,
  createdAt,
  primaryColor,
  secondaryColor,
  file,
}: UseCareerModalActionsProps) => {
  const handleSave = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();

    if (mode === "create") {
      if (!clubName.trim() || !nation.trim() || !managerName.trim()) {
        toast.warning(
          "Preencha todos os campos obrigatórios (Clube, País e Técnico)!",
        );
        return;
      }

      const clubRes = validateEntityName(clubName, "Clube", { required: true });
      if (!clubRes.valid) {
        toast.warning(clubRes.error!);
        return;
      }

      const managerRes = validateEntityName(managerName, "Técnico", {
        required: true,
      });
      if (!managerRes.valid) {
        toast.warning(managerRes.error!);
        return;
      }

      if (createdAt.trim()) {
        const dateRes = validateFullDate(createdAt, {
          required: false,
          label: "Data",
        });
        if (!dateRes.valid) {
          toast.warning(dateRes.error!);
          return;
        }
      }

      if (!CAREER_COUNTRY_OPTIONS.includes(nation.trim())) {
        toast.warning("Selecione um país válido da lista!");
        return;
      }

      const pColorRes = validateHexColor(primaryColor, "Cor primária", true);
      const sColorRes = validateHexColor(secondaryColor, "Cor secundária", true);
      if (!pColorRes.valid || !sColorRes.valid) {
        toast.warning(pColorRes.error || sColorRes.error || "Selecione as 2 cores do clube!");
        return;
      }

      setIsLoading(true);

      try {
        const newCareer = await UseCreateCareer({
          club: clubName,
          manager: managerName,
          nation,
          createdAt,
          primaryColor,
          secondaryColor,
        });

        await ServiceCareer.saveCareer(newCareer);
        toast.success("Carreira criada com sucesso!");
        closeModal();
      } catch (error) {
        console.error("Erro ao criar carreira:", error);
        const msg =
          error instanceof Error
            ? error.message
            : "Ocorreu um erro ao criar a carreira.";
        if (msg.toLowerCase().includes("preencha")) {
          toast.warning(msg);
        } else {
          toast.error(msg);
        }
      } finally {
        setIsLoading(false);
      }
      return;
    }

    if (!selectedCareer) {
      toast.warning("Nenhuma carreira selecionada.");
      return;
    }

    if (mode === "edit" && (!clubName.trim() || !managerName.trim())) {
      toast.warning("Clube e Técnico não podem ficar vazios!");
      return;
    }

    const editClubRes = validateEntityName(clubName, "Clube", { required: true });
    if (!editClubRes.valid) {
      toast.warning(editClubRes.error!);
      return;
    }

    const editManagerRes = validateEntityName(managerName, "Técnico", {
      required: true,
    });
    if (!editManagerRes.valid) {
      toast.warning(editManagerRes.error!);
      return;
    }

    if (createdAt.trim()) {
      const editDateRes = validateFullDate(createdAt, {
        required: false,
        label: "Data",
      });
      if (!editDateRes.valid) {
        toast.warning(editDateRes.error!);
        return;
      }
    }

    if (file) {
      const imgRes = validateImageFile(file, { required: false });
      if (!imgRes.valid) {
        toast.warning(imgRes.error!);
        return;
      }
    }

    const trimmedNation = nation.trim();
    const isNationChanged =
      trimmedNation.length > 0 &&
      trimmedNation !== (selectedCareer.nation || "").trim();

    if (
      mode === "edit" &&
      isNationChanged &&
      !CAREER_COUNTRY_OPTIONS.includes(trimmedNation)
    ) {
      toast.warning("Selecione um país válido da lista!");
      return;
    }

    setIsLoading(true);

    let finalImageUrl: string | undefined = undefined;
    try {
      if (file) {
        finalImageUrl = await CloudinaryService.uploadImage(file, {
          purpose: "careerBadge",
          careerId: selectedCareer.id,
        });
      }

      const dateToSave = convertStringToDate(createdAt);

      const updatedCareer = await SaveEditClub(
        selectedCareer,
        primaryColor,
        secondaryColor,
        finalImageUrl,
        clubName.trim(),
        managerName.trim(),
        dateToSave,
        isNationChanged ? trimmedNation : undefined,
      );

      setSelectedCareer?.(updatedCareer);
      toast.success("Carreira atualizada com sucesso!");
      closeModal();
    } catch (error) {
      if (finalImageUrl) {
        await CloudinaryService.cleanupFailedUploadByUrl(finalImageUrl);
      }
      console.error("Erro ao atualizar o clube:", error);
      const msg =
        error instanceof Error
          ? error.message
          : "Ocorreu um erro ao atualizar o clube.";
      if (
        msg.toLowerCase().includes("preencha") ||
        msg.toLowerCase().includes("vazio")
      ) {
        toast.warning(msg);
      } else {
        toast.error(msg);
      }
    } finally {
      setIsLoading(false);
    }
  };

  return { handleSave };
};
