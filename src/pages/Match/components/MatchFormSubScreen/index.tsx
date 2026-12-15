import { CSSProperties, FormEvent, ReactNode, RefObject } from "react";
import { Career } from "../../../../common/interfaces/Career";
import { ClubData } from "../../../../common/interfaces/club/clubData";
import { Match } from "../../../../common/interfaces/Match";
import { Players } from "../../../../common/interfaces/playersInfo/players";
import ContainerForm from "../../../../components/ContainerForm";
import Form from "../../../../components/Form";
import HeaderSeason from "../../../../components/HeaderSeason";
import Load from "../../../../components/Load";
import Navbar from "../../../../ui/Navbar";
import Styles from "./MatchFormSubScreen.module.css";

export type MatchFormSubScreenProps = {
  career: Career;
  match?: Match;
  seasonData?: ClubData;
  isPlayer?: boolean;
  player?: Players;
  titleText: string;
  onClose: () => void;
  onSave: () => void;
  isLoading?: boolean;
  saveLabel?: string;
  containerStyle?: CSSProperties;
  formRef?: RefObject<HTMLFormElement>;
  onSubmit?: (e: FormEvent<HTMLFormElement>) => void;
  children: ReactNode;
};

export const MatchFormSubScreen = ({
  career,
  match,
  seasonData,
  isPlayer,
  player,
  titleText,
  onClose,
  onSave,
  isLoading = false,
  saveLabel = "Salvar",
  containerStyle,
  formRef,
  onSubmit,
  children,
}: MatchFormSubScreenProps) => {
  if (isLoading) {
    return <Load />;
  }

  const isCollapsible = Boolean(match || isPlayer);

  return (
    <>
      <HeaderSeason
        match={match}
        seasonData={seasonData}
        isPlayer={isPlayer}
        player={player}
        collapsible={isCollapsible}
        careerId={career.id}
        career={career}
        backSeasons={onClose}
        titleText={titleText}
      />

      <Navbar
        save={onSave}
        options={["", saveLabel, ""]}
        activeOption={1}
        onOptionClick={() => {}}
        stickyTop={isCollapsible ? 48 : undefined}
      />

      <ContainerForm className={Styles.container} style={containerStyle}>
        <Form className={Styles.form} ref={formRef} onSubmit={onSubmit}>
          {children}
        </Form>
      </ContainerForm>
    </>
  );
};

export default MatchFormSubScreen;
