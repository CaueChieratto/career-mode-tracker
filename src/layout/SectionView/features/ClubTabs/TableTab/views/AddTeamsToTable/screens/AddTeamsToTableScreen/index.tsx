import { useRef, useEffect, useMemo, useState, useCallback } from "react";
import Styles from "./AddTeamsToTableScreen.module.css";
import FormSection, { Field } from "../../../../../../../../../components/FormSection";
import HeaderSeason from "../../../../../../../../../components/HeaderSeason";
import Load from "../../../../../../../../../components/Load";
import Navbar from "../../../../../../../../../ui/Navbar";
import { useTableTeamActions } from "../../hooks/useTableTeamActions";
import { useTableTeamForm } from "../../hooks/useTableTeamForm";
import { ServiceTable } from "../../../../../../../../../common/services/ServiceTable";
import { useAddTeamsToTableContext } from "../../contexts/context";
import Form from "../../../../../../../../../components/Form";
import {
  QualificationZone,
  TableRowData,
} from "../../../../../../../../../common/interfaces/Table";
import { TableTeamData } from "../../../../../../../../../common/interfaces/TableTeamData";
import {
  getEmptyTableTeamStatFormValues,
  resolveTableTeamStatValues,
} from "../../helpers/tableTeamFormStats";
import { useToast } from "../../../../../../../../../common/hooks/UseToast";
import { usePartnerClubBadges } from "../../../../../FinanceTab/views/ManageClauses/hooks/usePartnerClubBadges";
import { ServiceClubBadges } from "../../../../../../../../../common/services/ServiceClubBadges";
import {
  isClubNameMatch,
  normalizeClubName,
} from "../../../../../FinanceTab/views/ManageClauses/helpers/findClubBadgeInDatabase";

const mapFormCustomZone = (label?: string): QualificationZone | undefined => {
  switch (label) {
    case "Campeão":
      return "first";
    case "Liga dos Campeões":
      return "champions";
    case "Liga Europeia":
      return "europa";
    case "Conference League":
      return "conference";
    case "Rebaixamento":
      return "relegation";
    case "Acesso":
      return "promotion";
    case "Play-off para Promoção":
      return "promotion_playoff";
    case "Nenhuma":
      return "none";
    default:
      return undefined;
  }
};

export const AddTeamsToTableScreen = () => {
  const formRef = useRef<HTMLFormElement>(null);
  const [addedTeamNames, setAddedTeamNames] = useState<string[]>([]);
  const [tableRows, setTableRows] = useState<TableTeamData[]>([]);
  const [fetchedTeamToEdit, setFetchedTeamToEdit] = useState<
    TableRowData | undefined
  >(undefined);

  const {
    career,
    season,
    teamId,
    teamToEdit,
    onClose,
    formValues,
    setFormValues,
    handleInputChange,
    handleKeyDown,
    handleKeyUp,
    handleBooleanChange,
  } = useAddTeamsToTableContext();

  const effectiveTeamToEdit = teamToEdit ?? fetchedTeamToEdit;

  useEffect(() => {
    const fetchTable = async () => {
      if (career?.id && season?.id) {
        try {
          const data = await ServiceTable.getTableBySeason(
            career.id,
            season.id,
          );
          setAddedTeamNames(data.map((t) => t.name));
          setTableRows(data);
          if (teamId && !teamToEdit) {
            const found = data.find((t) => t.id === teamId);
            if (found) {
              setFetchedTeamToEdit({
                ...found,
                position: 0,
                zone: "none",
              });
            }
          }
        } catch (error) {
          console.error("Erro ao buscar tabela: ", error);
        }
      }
    };
    fetchTable();
  }, [career?.id, season?.id, teamId, teamToEdit]);

  useEffect(() => {
    if (effectiveTeamToEdit) {
      const t = effectiveTeamToEdit as TableRowData & { customZone?: string };
      const mapZoneToForm = (zone?: string) => {
        switch (zone) {
          case "first":
            return "Campeão";
          case "champions":
            return "Liga dos Campeões";
          case "europa":
            return "Liga Europeia";
          case "conference":
            return "Conference League";
          case "relegation":
            return "Rebaixamento";
          case "promotion":
            return "Acesso";
          case "promotion_playoff":
            return "Play-off para Promoção";
          case "none":
            return "Nenhuma";
          default:
            return "Padrão (Automático)";
        }
      };

      setFormValues({
        teamName: t.name,
        ...getEmptyTableTeamStatFormValues(),
        customZone: mapZoneToForm(t.customZone),
      });
    }
  }, [effectiveTeamToEdit, setFormValues]);

  const userTeamPlayed = useMemo(() => {
    const normClub = career?.clubName?.trim().toLowerCase();
    if (!normClub) return undefined;
    const sourceRows = tableRows.length > 0 ? tableRows : season?.table || [];
    const userRow = sourceRows.find(
      (r) => r.name?.trim().toLowerCase() === normClub,
    );
    return userRow ? userRow.played : undefined;
  }, [career?.clubName, tableRows, season?.table]);

  const { formFields } = useTableTeamForm({
    addedTeamNames,
    resolvedTeamToEdit: fetchedTeamToEdit,
    userTeamPlayed,
  });
  const { isSaving, saveTableTeam, deleteTableTeam } = useTableTeamActions(
    fetchedTeamToEdit,
    userTeamPlayed,
  );
  const { confirm } = useToast();

  const actionClick = async (action: string) => {
    if (action === "DELETE_TEAM") {
      const confirmed = await confirm(
        "Deseja realmente excluir este time da tabela?",
        { tone: "danger", confirmLabel: "Excluir" },
      );
      if (confirmed) {
        await deleteTableTeam();
      }
    }
  };

  const tableTeamPreview = useMemo(() => {
    if (!teamId || !effectiveTeamToEdit) return undefined;

    const liveStats = resolveTableTeamStatValues(
      formValues,
      effectiveTeamToEdit,
      userTeamPlayed,
    );
    const liveName =
      formValues.teamName?.trim() || effectiveTeamToEdit.name || "";

    const updatedRows = tableRows.map((row) =>
      row.id === effectiveTeamToEdit.id
        ? {
            ...row,
            name: liveName,
            played: liveStats.played,
            won: liveStats.won,
            drawn: liveStats.drawn,
            lost: liveStats.lost,
            goalsFor: liveStats.goalsFor,
            goalsAgainst: liveStats.goalsAgainst,
            points: liveStats.points,
            goalDiff: liveStats.goalDiff,
          }
        : row,
    );

    const sorted = [...updatedRows].sort((a, b) => {
      if (b.points !== a.points) return b.points - a.points;
      if (b.goalDiff !== a.goalDiff) return b.goalDiff - a.goalDiff;
      return b.goalsFor - a.goalsFor;
    });

    const rankIndex = sorted.findIndex((r) => r.id === effectiveTeamToEdit.id);
    const livePosition =
      rankIndex >= 0 ? rankIndex + 1 : effectiveTeamToEdit.position || 0;

    const explicitZone = mapFormCustomZone(formValues.customZone);
    const savedRow = tableRows.find((r) => r.id === effectiveTeamToEdit.id);
    const savedZone = mapFormCustomZone(
      (savedRow as (TableTeamData & { customZone?: string }) | undefined)
        ?.customZone,
    );
    const liveZone: QualificationZone =
      explicitZone ??
      savedZone ??
      (livePosition === 1 ? "first" : effectiveTeamToEdit.zone || "none");

    const matchingTeamBadge =
      effectiveTeamToEdit.badge ||
      (liveName === career.clubName ? career.teamBadge : undefined) ||
      season?.teams?.find((t) => t.name === liveName)?.badge;

    return {
      teamName: liveName,
      teamBadge: matchingTeamBadge,
      position: livePosition,
      points: liveStats.points,
      zone: liveZone,
    };
  }, [
    teamId,
    effectiveTeamToEdit,
    formValues,
    tableRows,
    career.clubName,
    career.teamBadge,
    season?.teams,
  ]);

  const { getClubBadgeUrl: getLocalBadgeUrl } = usePartnerClubBadges(
    career ?? ({} as never),
    season ?? ({} as never),
    [],
  );
  const [catalogBadges, setCatalogBadges] = useState<
    Record<string, { name: string; badge?: string }>
  >({});

  useEffect(() => {
    let active = true;
    void ServiceClubBadges.getAvailableClubsCatalog()
      .then((catalog) => {
        if (active && catalog) setCatalogBadges(catalog);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const getTeamBadgeUrl = useCallback(
    (clubName?: string): string | undefined => {
      if (!clubName || !clubName.trim()) return undefined;
      const fromLocal = getLocalBadgeUrl(clubName);
      if (fromLocal) return fromLocal;

      const clean = normalizeClubName(clubName);
      const exact = catalogBadges[clean];
      if (exact?.badge) return exact.badge;

      for (const item of Object.values(catalogBadges)) {
        if (item.name && isClubNameMatch(item.name, clubName) && item.badge) {
          return item.badge;
        }
      }
      return undefined;
    },
    [getLocalBadgeUrl, catalogBadges],
  );

  const groupedSections = useMemo(() => {
    const teamSection = formFields.find((s) => s.title === "Seleção de Equipe");
    const zoneSection = formFields.find(
      (s) => s.title === "Classificação Manual",
    );
    const matchStatsSection = formFields.find(
      (s) => s.title === "Estatísticas de Partidas",
    );
    const goalStatsSection = formFields.find(
      (s) => s.title === "Estatísticas de Gols",
    );
    const maintenanceSection = formFields.find(
      (s) => s.title === "Manutenção",
    );

    const result: { title: string; fields: Field[][] }[] = [];

    if (teamSection) {
      const teamRows = teamSection.fields.map((row) =>
        row.map((f) =>
          f.id === "teamName" ? { ...f, getOptionBadge: getTeamBadgeUrl } : f,
        ),
      );
      const zoneRows = zoneSection ? zoneSection.fields : [];
      result.push({
        title: zoneSection ? "Equipe e Classificação" : "Seleção de Equipe",
        fields: [...teamRows, ...zoneRows],
      });
    }

    if (matchStatsSection || goalStatsSection) {
      const shortLabels: Record<string, string> = {
        played: "J",
        won: "V",
        drawn: "E",
        lost: "D",
      };
      const matchFlat = (matchStatsSection?.fields.flat() || []).map((f) => ({
        ...f,
        name: shortLabels[f.id] || f.name,
        colSpan: 3,
      }));
      const goalFlat = (goalStatsSection?.fields.flat() || []).map((f) => ({
        ...f,
        colSpan: 6,
      }));
      const statsRows: Field[][] = [];
      if (matchFlat.length > 0) statsRows.push(matchFlat);
      if (goalFlat.length > 0) statsRows.push(goalFlat);

      result.push({
        title: "Estatísticas",
        fields: statsRows,
      });
    }

    if (maintenanceSection) {
      result.push({
        title: maintenanceSection.title,
        fields: maintenanceSection.fields,
      });
    }

    return result;
  }, [formFields, getTeamBadgeUrl]);

  if (isSaving) {
    return <Load />;
  }

  return (
    <>
      <HeaderSeason
        careerId={career.id}
        career={career}
        collapsible={true}
        titleText={teamId ? "Editar Time na Tabela" : "Adicionar Time na Tabela"}
        tableTeamPreview={tableTeamPreview}
        backSeasons={onClose}
      />
      <Navbar
        save={saveTableTeam}
        options={["", "Salvar", ""]}
        activeOption={1}
        onOptionClick={() => {}}
        stickyTop={56}
      />
      <div className={Styles.container}>
        <Form className={Styles.form} ref={formRef}>
          {groupedSections.map((section, index) => (
            <FormSection
              key={index}
              variant="grouped"
              title={section.title}
              rows={section.fields}
              formValues={formValues}
              onActionClick={actionClick}
              onInputChange={handleInputChange}
              isEditing={!!teamId}
              onBooleanChange={handleBooleanChange}
              onKeyDown={handleKeyDown}
              onKeyUp={handleKeyUp}
            />
          ))}
        </Form>
      </div>
    </>
  );
};
