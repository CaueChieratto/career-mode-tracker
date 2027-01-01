import { useState, useRef } from "react";
import { toast } from "../../../../../common/services/ToastService";
import { validateImageFile } from "../../../../../common/validators";

export const useFilePicker = () => {
  const [file, setFile] = useState<File | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const isClicking = useRef(false);

  const pickFile = () => {
    if (!isClicking.current) {
      isClicking.current = true;
      inputRef.current?.click();
      setTimeout(() => {
        isClicking.current = false;
      }, 500);
    }
  };

  const onFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFile = e.target.files?.[0] ?? null;

    if (!selectedFile) {
      setFile(null);
      return;
    }

    const result = validateImageFile(selectedFile, { required: true });
    if (result.valid) {
      setFile(selectedFile);
    } else {
      setFile(null);
      e.target.value = "";
      toast.warning(result.error || "Por favor, selecione uma imagem válida.");
    }
  };

  return { file, inputRef, pickFile, onFileChange };
};
