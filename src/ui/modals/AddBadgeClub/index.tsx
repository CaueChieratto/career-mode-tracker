import Styles from "./AddBadgeClub.module.css";
import Load from "../../../components/Load";
import { FiUpload } from "react-icons/fi";
import { useClubColors } from "../../../common/hooks/Colors/UseClubColors";
import { ColorsService } from "../../../common/services/ColorsService";
import { useAddBadge } from "./hooks/useAddBadge";

type AddBadgeClubProps = {
  closeModal: () => void;
  teamName: string;
  careerId: string;
  seasonId: string;
  onSuccess?: () => void;
};

export const AddBadgeClub = ({
  closeModal,
  teamName,
  careerId,
  seasonId,
  onSuccess,
}: AddBadgeClubProps) => {
  const { file, preview, isLoading, error, handleFileChange, handleSubmit } =
    useAddBadge({ careerId, seasonId, teamName, onSuccess, closeModal });

  const { clubColor } = useClubColors(
    ColorsService.getColorSaved(careerId || "default") || "#ffffff",
  );

  if (isLoading) return <Load />;

  const titleText = preview
    ? `Escudo selecionado${teamName ? ` (${teamName})` : ""}`
    : `Selecionar escudo${teamName ? ` de ${teamName}` : ""}`;

  return (
    <form className={Styles.form} onSubmit={handleSubmit}>
      <label htmlFor="badge-upload" className={Styles.grouped_upload_card}>
        <div className={Styles.circle_preview}>
          {preview ? (
            <img
              src={preview}
              alt="Preview do escudo"
              className={Styles.preview_img}
            />
          ) : (
            <FiUpload size={26} />
          )}
        </div>
        <div className={Styles.upload_meta}>
          <span className={Styles.upload_title}>{titleText}</span>
          <span className={Styles.upload_sub}>PNG, JPG ou WEBP</span>
        </div>
        <input
          id="badge-upload"
          type="file"
          accept="image/png, image/jpeg, image/webp"
          onChange={handleFileChange}
          className={Styles.file_input}
        />
      </label>

      {error && <span className={Styles.error}>{error}</span>}

      <div className={Styles.actions}>
        <button
          type="button"
          className={Styles.cancel_btn}
          onClick={closeModal}
        >
          Cancelar
        </button>
        <button
          type="submit"
          className={Styles.save_btn}
          disabled={!file}
          style={{ backgroundColor: clubColor }}
        >
          Salvar
        </button>
      </div>
    </form>
  );
};
