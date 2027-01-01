import { useState, ChangeEvent, FormEvent } from "react";
import { CloudinaryService } from "../../../../../common/services/CloudinaryService";
import { CareerBadgeService } from "../../services/CareerBadgeService";
import { toast } from "../../../../../common/services/ToastService";
import { validateImageFile } from "../../../../../common/validators";

type UseAddBadgeProps = {
  careerId: string;
  seasonId: string;
  teamName: string;
  onSuccess?: () => void;
  closeModal: () => void;
};

export const useAddBadge = ({
  careerId,
  seasonId,
  teamName,
  onSuccess,
  closeModal,
}: UseAddBadgeProps) => {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const selectedFile = e.target.files[0];
      const fileRes = validateImageFile(selectedFile, { required: true });
      if (!fileRes.valid) {
        setError(fileRes.error || "Imagem inválida.");
        return;
      }
      setFile(selectedFile);
      setPreview(URL.createObjectURL(selectedFile));
      setError(null);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const fileRes = validateImageFile(file, { required: true });
    if (!fileRes.valid || !file) {
      setError(fileRes.error || "Por favor, selecione uma imagem.");
      return;
    }

    let uploadedImageUrl: string | undefined;
    try {
      setIsLoading(true);
      setError(null);

      uploadedImageUrl = await CloudinaryService.uploadImage(file, {
        purpose: "teamBadge",
        careerId,
      });

      await CareerBadgeService.updateTeamBadge({
        careerId,
        seasonId,
        teamName,
        imageUrl: uploadedImageUrl,
      });

      toast.success("Escudo atualizado com sucesso!");
      if (onSuccess) onSuccess();
      closeModal();
    } catch (err) {
      if (uploadedImageUrl) {
        await CloudinaryService.cleanupFailedUploadByUrl(uploadedImageUrl);
      }
      setError(
        err instanceof Error
          ? err.message
          : "Ocorreu um erro ao salvar o escudo.",
      );
    } finally {
      setIsLoading(false);
    }
  };

  return {
    file,
    preview,
    isLoading,
    error,
    handleFileChange,
    handleSubmit,
  };
};
