import { IoMdTime, IoIosPerson } from "react-icons/io";
import { GiSoccerBall } from "react-icons/gi";
import { TbTargetArrow } from "react-icons/tb";
import { Field } from "../../../../../../../../components/FormSection";
import { RefereeCard } from "../../../../../../../../ui/IconsSVG/RefereeCard";
import { chunkArray } from "../chunkArray";
import { OpponentPlayer } from "../../../../../../../../common/interfaces/OpponentPlayer";

export const buildFormFields = (
  hasExtraTime: boolean,
  hasPenalties: boolean,
  opponentScore: number = 0,
  opponentCardCount: number = 0,
  opponentOwnGoalCount: number = 0,
  userScore: number = 0,
  goalOptions: string[] = [],
  booleanValues: Record<string, boolean> = {},
  homeTeam: string = "Mandante",
  awayTeam: string = "Visitante",
  formValues: Record<string, string> = {},
  opponentPlayerOptions: string[] = [],
  opponentPlayers?: OpponentPlayer[],
  opponentTeam?: string,
): { title: string; fields: Field[][] }[] => {
  const getFilteredOpponentOptions = (currentValue?: string): string[] => {
    const search = (currentValue ?? "").trim();
    if (opponentPlayers && opponentTeam) {
      if (!search) {
        const teamPlayers = opponentPlayers
          .filter(
            (p) =>
              (p.team &&
                p.team.trim().toLowerCase() ===
                  opponentTeam.trim().toLowerCase()) ||
              p.isFormerPlayer,
          )
          .map((p) => p.name);

        if (teamPlayers.length > 0) {
          return teamPlayers;
        }
        return opponentPlayers.map((p) => p.name);
      }
      return opponentPlayers.map((p) => p.name);
    }

    if (!search) return opponentPlayerOptions;
    const normalizeNfd = (s: string) =>
      s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    const normalizedSearch = normalizeNfd(search);
    return opponentPlayerOptions.filter((opt) =>
      normalizeNfd(opt).includes(normalizedSearch),
    );
  };

  const stoppageFields: Field[] = [
    {
      id: "stoppage1T",
      name: "Acréscimos",
      subLabel: "1º Tempo",
      inputType: "number",
      placeholder: "Ex: 2",
      icon: <IoMdTime />,
      showIcon: true,
      colSpan: 6,
    },
    {
      id: "stoppage2T",
      name: "Acréscimos",
      subLabel: "2º Tempo",
      inputType: "number",
      placeholder: "Ex: 4",
      icon: <IoMdTime />,
      showIcon: true,
      colSpan: 6,
    },
  ];

  const opponentControlFields: Field[] = [
    {
      id: "opponentCardCount",
      name: "Qtd. Jogadores Adv.",
      inputType: "number",
      placeholder: "Ex: 2",
      icon: <RefereeCard type="yellow" />,
      colSpan: userScore > 0 ? 6 : 12,
    },
  ];

  if (userScore > 0) {
    opponentControlFields.push({
      id: "opponentOwnGoalCount",
      name: "Qtd. Gols Contra",
      inputType: "number",
      placeholder: "Ex: 1",
      icon: <GiSoccerBall />,
      colSpan: 6,
    });
  }

  const formSections: { title: string; fields: Field[][] }[] = [
    {
      title: "Resultado e Tempo de Jogo",
      fields: [
        [
          {
            id: "homeScore",
            name: "Gols",
            subLabel: homeTeam,
            inputType: "number",
            placeholder: "Ex: 2",
            icon: <GiSoccerBall />,
            showIcon: true,
            colSpan: 6,
          },
          {
            id: "awayScore",
            name: "Gols",
            subLabel: awayTeam,
            inputType: "number",
            placeholder: "Ex: 1",
            icon: <GiSoccerBall />,
            showIcon: true,
            colSpan: 6,
          },
        ],
        stoppageFields,
        [
          {
            id: "opponentMvpName",
            name: "Nome do MVP (Adversário)",
            inputType: "searchable-select",
            options: getFilteredOpponentOptions(formValues.opponentMvpName),
            placeholder: "Ex: J. Jogador",
            icon: <IoIosPerson />,
            colSpan: 8,
          },
          {
            id: "opponentMvpRating",
            name: "Nota do MVP",
            inputType: "number",
            placeholder: "Ex: 9.5",
            icon: <TbTargetArrow />,
            colSpan: 4,
          },
        ],
      ],
    },
    {
      title: "Eventos do Adversário - Controle",
      fields: [opponentControlFields],
    },
  ];

  if (opponentScore > 0) {
    for (let i = 0; i < opponentScore; i++) {
      const availableGoalOptions = goalOptions.filter((option) => {
        for (let j = 0; j < opponentScore; j++) {
          if (i !== j && formValues[`opponentAssistTo_${j}`] === option) {
            return false;
          }
        }
        return true;
      });

      formSections.push({
        title: `Eventos do Adversário - Gol ${i + 1} & Assistência`,
        fields: [
          [
            {
              id: `opponentGoalPlayer_${i}`,
              name: `Autor do Gol ${i + 1}`,
              inputType: "searchable-select",
              options: getFilteredOpponentOptions(
                formValues[`opponentGoalPlayer_${i}`],
              ),
              placeholder: "Ex: J. Jogador",
              icon: <IoIosPerson />,
              colSpan: 6,
            },
            {
              id: `opponentGoalMinute_${i}`,
              name: `Minuto do Gol ${i + 1}`,
              inputType: "text",
              inputMode: "decimal",
              placeholder: "Ex: 39 ou 45,1",
              icon: <IoMdTime />,
              colSpan: 6,
            },
          ],
          [
            {
              id: `opponentAssistPlayer_${i}`,
              name: `Autor da Assist. ${i + 1}`,
              inputType: "searchable-select",
              options: getFilteredOpponentOptions(
                formValues[`opponentAssistPlayer_${i}`],
              ),
              placeholder: "Ex: J. Jogador 2",
              icon: <IoIosPerson />,
              colSpan: 6,
            },
            {
              id: `opponentAssistTo_${i}`,
              name: `Referente ao:`,
              inputType: "custom-select",
              options: availableGoalOptions,
              placeholder: "Selecione o gol...",
              icon: <TbTargetArrow />,
              colSpan: 6,
            },
          ],
        ],
      });
    }
  }

  if (opponentCardCount > 0) {
    for (let i = 0; i < opponentCardCount; i++) {
      const disciplineFields: Field[][] = [];
      const hasYellow = booleanValues[`opponentYellow_${i}`];
      const hasSecondYellow = booleanValues[`opponentSecondYellow_${i}`];
      const hasRed = booleanValues[`opponentRed_${i}`];

      const playerField: Field = {
        id: `opponentCardPlayer_${i}`,
        name: `Jogador Advertido ${i + 1}`,
        inputType: "searchable-select",
        options: getFilteredOpponentOptions(
          formValues[`opponentCardPlayer_${i}`],
        ),
        placeholder: "Ex: J. Jogador",
        icon: <IoIosPerson />,
      };

      const yellowMinField: Field = {
        id: `opponentYellowMin_${i}`,
        name: "Minuto 1º C. Amarelo",
        inputType: "text",
        inputMode: "decimal",
        placeholder: "Ex: 35 ou 45,1",
        icon: <RefereeCard type="yellow" />,
      };

      const secondYellowMinField: Field = {
        id: `opponentSecondYellowMin_${i}`,
        name: "Minuto 2º C. Amarelo",
        inputType: "text",
        inputMode: "decimal",
        placeholder: "Ex: 65 ou 90,1",
        icon: <RefereeCard type="yellow" />,
      };

      const redMinField: Field = {
        id: `opponentRedMin_${i}`,
        name: "Minuto C. Vermelho",
        inputType: "text",
        inputMode: "decimal",
        placeholder: "Ex: 70 ou 90,1",
        icon: <RefereeCard type="red" />,
      };

      const cardColSpan = hasYellow ? 4 : 6;
      const cardsRow: Field[] = [
        {
          id: `opponentYellow_${i}`,
          name: "Amarelo",
          checkbox: true,
          showIcon: true,
          icon: <RefereeCard type="yellow" />,
          colSpan: cardColSpan,
        },
      ];

      if (hasYellow) {
        cardsRow.push({
          id: `opponentSecondYellow_${i}`,
          name: "2º Amarelo",
          checkbox: true,
          showIcon: true,
          icon: <RefereeCard type="yellow" />,
          colSpan: cardColSpan,
        });
      }

      cardsRow.push({
        id: `opponentRed_${i}`,
        name: "Vermelho",
        checkbox: true,
        showIcon: true,
        icon: <RefereeCard type="red" />,
        colSpan: cardColSpan,
      });

      const hasFirstMin = hasYellow || hasRed;
      const playerRow: Field[] = [
        { ...playerField, colSpan: hasFirstMin ? 6 : 12 },
      ];
      if (hasYellow) {
        playerRow.push({ ...yellowMinField, colSpan: 6 });
      } else if (hasRed) {
        playerRow.push({ ...redMinField, colSpan: 6 });
      }
      disciplineFields.push(playerRow);

      if (hasYellow && hasSecondYellow) {
        disciplineFields.push([{ ...secondYellowMinField, colSpan: 12 }]);
      } else if (hasYellow && hasRed) {
        disciplineFields.push([{ ...redMinField, colSpan: 12 }]);
      }

      disciplineFields.push(cardsRow);

      formSections.push({
        title:
          opponentCardCount === 1
            ? "Eventos do Adversário - Disciplina"
            : `Eventos do Adversário - Disciplina ${i + 1}`,
        fields: disciplineFields,
      });
    }
  }

  if (opponentOwnGoalCount > 0 && userScore > 0) {
    const ownGoalFields: Field[] = [];

    for (let i = 0; i < opponentOwnGoalCount; i++) {
      ownGoalFields.push(
        {
          id: `opponentOwnGoalPlayer_${i}`,
          name: `Autor do Gol Contra ${i + 1}`,
          inputType: "searchable-select",
          options: getFilteredOpponentOptions(
            formValues[`opponentOwnGoalPlayer_${i}`],
          ),
          placeholder: "Ex: J. Jogador",
          icon: <IoIosPerson />,
          colSpan: 6,
        },
        {
          id: `opponentOwnGoalMinute_${i}`,
          name: `Minuto do Gol Contra ${i + 1}`,
          inputType: "text",
          inputMode: "decimal",
          placeholder: "Ex: 39 ou 45,1",
          icon: <IoMdTime />,
          colSpan: 6,
        },
      );
    }

    formSections.push({
      title: "Eventos do Adversário - Gols Contra",
      fields: chunkArray(ownGoalFields, 2),
    });
  }

  formSections.push(
    {
      title: "Tempo Extra",
      fields: [
        [
          {
            id: "hasExtraTime",
            name: "Teve Prorrogação?",
            checkbox: true,
            compactRow: true,
            showIcon: true,
            icon: <IoMdTime />,
            colSpan: 12,
          },
        ],
        ...(hasExtraTime
          ? [
              [
                {
                  id: "stoppageET1",
                  name: "Acréscimos",
                  subLabel: "1º Tempo Extra",
                  inputType: "number",
                  placeholder: "Ex: 1",
                  icon: <IoMdTime />,
                  showIcon: true,
                  colSpan: 6,
                },
                {
                  id: "stoppageET2",
                  name: "Acréscimos",
                  subLabel: "2º Tempo Extra",
                  inputType: "number",
                  placeholder: "Ex: 3",
                  icon: <IoMdTime />,
                  showIcon: true,
                  colSpan: 6,
                },
              ],
            ]
          : []),
      ],
    },
    {
      title: "",
      fields: [
        [
          {
            id: "hasPenalties",
            name: "Teve Disputa de Pênaltis?",
            checkbox: true,
            compactRow: true,
            showIcon: true,
            icon: <GiSoccerBall />,
            colSpan: 12,
          },
        ],
        ...(hasPenalties
          ? [
              [
                {
                  id: "homePenScore",
                  name: "Pênaltis",
                  subLabel: homeTeam,
                  inputType: "number",
                  placeholder: "Ex: 5",
                  icon: <GiSoccerBall />,
                  showIcon: true,
                  colSpan: 6,
                },
                {
                  id: "awayPenScore",
                  name: "Pênaltis",
                  subLabel: awayTeam,
                  inputType: "number",
                  placeholder: "Ex: 3",
                  icon: <GiSoccerBall />,
                  showIcon: true,
                  colSpan: 6,
                },
              ],
            ]
          : []),
      ],
    },
  );

  return formSections;
};
