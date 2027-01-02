import { GiSoccerBall } from "react-icons/gi";
import { IoIosStats } from "react-icons/io";
import { FaStar } from "react-icons/fa";
import { TbShieldCancel, TbTargetArrow } from "react-icons/tb";
import { Field } from "../../../../../../../../components/FormSection";
import { RefereeCard } from "../../../../../../../../ui/IconsSVG/RefereeCard";
import { OwnGoal } from "../../../../../../../../ui/IconsSVG/OwnGoal";

const chunkPairWithColSpan = (fields: Field[]): Field[][] => {
  if (fields.length === 0) return [];
  const rows: Field[][] = [];
  for (let i = 0; i < fields.length; i += 2) {
    const slice = fields.slice(i, i + 2);
    const colSpan = slice.length === 1 ? 12 : 6;
    rows.push(slice.map((f) => ({ ...f, colSpan })));
  }
  return rows;
};

export const FormFields = (
  subOptions: string[],
  isStarter: boolean,
  matchGoalsCount: number = 0,
  assistsCount: number = 0,
  goalOptions: string[] = [],
  ownGoalsCount: number = 0,
  hasYellowCard: boolean = false,
  hasSecondYellowCard: boolean = false,
  hasRedCard: boolean = false,
  formValues: Record<string, string> = {},
  isGoalkeeper: boolean = false,
): { title: string; fields: readonly (readonly Field[])[] }[] => {
  const goalMinuteFields: Field[] = Array.from({ length: matchGoalsCount }).map(
    (_, i) => ({
      id: `goalMinute_${i}`,
      name: `Minuto do Gol ${i + 1}`,
      inputType: "text",
      inputMode: "decimal",
      placeholder: "Ex: 45 ou 45,1",
      icon: <GiSoccerBall />,
    }),
  );

  const assistFields: Field[] = Array.from({ length: assistsCount }).map(
    (_, i) => {
      const fieldId = `assistToGoal_${i}`;

      const selectedOthers = Array.from({ length: assistsCount })
        .map((_, j) => (j !== i ? formValues[`assistToGoal_${j}`] : null))
        .filter(Boolean);

      const filteredOptions = goalOptions.filter(
        (opt) => !selectedOthers.includes(opt),
      );

      return {
        id: fieldId,
        name: `Assist. ${i + 1} para:`,
        inputType: "custom-select",
        options: filteredOptions,
        placeholder: "Selecione o gol...",
        icon: <TbTargetArrow />,
      };
    },
  );

  const ownGoalMinuteFields: Field[] = Array.from({
    length: ownGoalsCount,
  }).map((_, i) => ({
    id: `ownGoalMinute_${i}`,
    name: `Minuto Gol Contra ${i + 1}`,
    inputType: "text",
    inputMode: "decimal",
    placeholder: "Ex: 45 ou 45,1",
    icon: <OwnGoal />,
  }));

  const penaltyGoalOptions: string[] = ["Nenhum"];
  for (let i = 0; i < matchGoalsCount; i++) {
    const minVal = formValues[`goalMinute_${i}`]?.trim();
    if (minVal) {
      penaltyGoalOptions.push(`${minVal}'`);
    }
  }

  const cardColSpan = hasYellowCard ? 4 : 6;
  const disciplineCards: Field[] = [
    {
      id: "yellowCard",
      name: "Amarelo",
      checkbox: true,
      showIcon: true,
      icon: <RefereeCard type="yellow" />,
      colSpan: cardColSpan,
    },
  ];

  if (hasYellowCard) {
    disciplineCards.push({
      id: "secondYellowCard",
      name: "2º Amarelo",
      checkbox: true,
      showIcon: true,
      icon: <RefereeCard type="yellow" />,
      colSpan: cardColSpan,
    });
  }

  disciplineCards.push({
    id: "redCard",
    name: "Vermelho",
    checkbox: true,
    showIcon: true,
    icon: <RefereeCard type="red" />,
    colSpan: cardColSpan,
  });

  const cardMinutesRaw: Field[] = [];
  if (hasYellowCard) {
    cardMinutesRaw.push({
      id: "yellowCardMinute",
      name: "Min. 1º Amarelo",
      inputType: "text",
      inputMode: "decimal",
      placeholder: "Ex: 35 ou 45,1",
      icon: <RefereeCard type="yellow" />,
    });
  }
  if (hasSecondYellowCard) {
    cardMinutesRaw.push({
      id: "secondYellowCardMinute",
      name: "Min. 2º Amarelo",
      inputType: "text",
      inputMode: "decimal",
      placeholder: "Ex: 65 ou 90,1",
      icon: <RefereeCard type="yellow" />,
    });
  }
  if (hasRedCard) {
    cardMinutesRaw.push({
      id: "redCardMinute",
      name: "Min. Vermelho",
      inputType: "text",
      inputMode: "decimal",
      placeholder: "Ex: 70 ou 90,1",
      icon: <RefereeCard type="red" />,
    });
  }

  const disciplineFields: Field[][] = [disciplineCards];

  if (cardMinutesRaw.length > 0) {
    const minColSpan = Math.floor(12 / cardMinutesRaw.length);
    disciplineFields.push(
      cardMinutesRaw.map((f) => ({ ...f, colSpan: minColSpan })),
    );
  }

  disciplineFields.push([
    {
      id: "substituteIn",
      name: isStarter ? "Saiu para a entrada de:" : "Entrou no lugar de:",
      inputType: "custom-select",
      options: subOptions,
      placeholder: "Selecione...",
      icon: <IoIosStats />,
      colSpan: 12,
    },
  ]);

  const firstGeneralRow: Field[] = isGoalkeeper
    ? [
        {
          id: "minutesPlayed",
          name: "Minutos",
          inputType: "number",
          placeholder: "Ex: 90",
          maxLength: 3,
          icon: <IoIosStats />,
          colSpan: 4,
        },
        {
          id: "rating",
          name: "Nota",
          inputType: "number",
          placeholder: "Ex: 8.5",
          icon: <FaStar />,
          colSpan: 4,
        },
        {
          id: "cleanSheets",
          name: "Defesas",
          inputType: "number",
          placeholder: "Ex: 1",
          icon: <TbShieldCancel />,
          colSpan: 4,
        },
      ]
    : [
        {
          id: "minutesPlayed",
          name: "Minutos Jogados",
          inputType: "number",
          placeholder: "Ex: 90",
          maxLength: 3,
          icon: <IoIosStats />,
          colSpan: 6,
        },
        {
          id: "rating",
          name: "Nota (Rating)",
          inputType: "number",
          placeholder: "Ex: 8.5",
          icon: <FaStar />,
          colSpan: 6,
        },
      ];

  return [
    {
      title: "Desempenho Geral",
      fields: [
        firstGeneralRow,
        [
          {
            id: "matchGoals",
            name: "Gols",
            inputType: "number",
            placeholder: "Ex: 1",
            icon: <GiSoccerBall />,
            colSpan: 4,
          },
          {
            id: "assists",
            name: "Assistências",
            inputType: "number",
            placeholder: "Ex: 1",
            icon: <TbTargetArrow />,
            colSpan: 4,
          },
          {
            id: "ownGoals",
            name: "Gols Contra",
            inputType: "number",
            placeholder: "Ex: 1",
            icon: <OwnGoal />,
            colSpan: 4,
          },
        ],
        ...chunkPairWithColSpan(goalMinuteFields),
        ...(matchGoalsCount > 0
          ? [
              [
                {
                  id: "penaltyGoal",
                  name: "Gol de Pênalti",
                  inputType: "custom-select" as const,
                  options: penaltyGoalOptions,
                  placeholder: "Selecione o gol...",
                  icon: <GiSoccerBall />,
                  colSpan: 12,
                },
              ],
            ]
          : []),
        ...chunkPairWithColSpan(assistFields),
        ...chunkPairWithColSpan(ownGoalMinuteFields),
      ],
    },
    {
      title: "Estatísticas",
      fields: [
        [
          {
            id: "totalFinishings",
            name: "Chutes",
            inputType: "number",
            placeholder: "Ex: 5",
            icon: <IoIosStats />,
            colSpan: 6,
          },
          {
            id: "finishingPrecision",
            name: "Precisão Chutes (%)",
            inputType: "number",
            placeholder: "Ex: 40",
            icon: <IoIosStats />,
            colSpan: 6,
          },
        ],
        [
          {
            id: "totalPasses",
            name: "Passes",
            inputType: "number",
            placeholder: "Ex: 50",
            icon: <IoIosStats />,
            colSpan: 6,
          },
          {
            id: "passPrecision",
            name: "Precisão Passes (%)",
            inputType: "number",
            placeholder: "Ex: 85",
            icon: <IoIosStats />,
            colSpan: 6,
          },
        ],
        [
          {
            id: "totalDribbles",
            name: "Conduções",
            inputType: "number",
            placeholder: "Ex: 4",
            icon: <IoIosStats />,
            colSpan: 6,
          },
          {
            id: "dribblePrecision",
            name: "Precisão Condu. (%)",
            inputType: "number",
            placeholder: "Ex: 50",
            icon: <IoIosStats />,
            colSpan: 6,
          },
        ],
        [
          {
            id: "totalTackles",
            name: "Divididas",
            inputType: "number",
            placeholder: "Ex: 4",
            icon: <IoIosStats />,
            colSpan: 6,
          },
          {
            id: "tacklePrecision",
            name: "Precisão Div. (%)",
            inputType: "number",
            placeholder: "Ex: 75",
            icon: <IoIosStats />,
            colSpan: 6,
          },
        ],
        [
          {
            id: "ballsRecovered",
            name: "Bolas Rec.",
            inputType: "number",
            placeholder: "Ex: 6",
            icon: <IoIosStats />,
            colSpan: 4,
          },
          {
            id: "ballsLost",
            name: "Bolas Perd.",
            inputType: "number",
            placeholder: "Ex: 3",
            icon: <IoIosStats />,
            colSpan: 4,
          },
          {
            id: "distanceKm",
            name: "Dist. (Km)",
            inputType: "number",
            placeholder: "Ex: 10.5",
            icon: <IoIosStats />,
            colSpan: 4,
          },
        ],
        [
          {
            id: "offsides",
            name: "Impedimentos",
            inputType: "number",
            placeholder: "Ex: 1",
            icon: <IoIosStats />,
            colSpan: 6,
          },
          {
            id: "foulsCommitted",
            name: "Faltas Cometidas",
            inputType: "number",
            placeholder: "Ex: 2",
            icon: <IoIosStats />,
            colSpan: 6,
          },
        ],
      ],
    },
    {
      title: "Estatísticas Avançadas",
      fields: [
        [
          {
            id: "foulsSuffered",
            name: "Faltas Sofridas",
            inputType: "number",
            placeholder: "Ex: 2",
            icon: <IoIosStats />,
            colSpan: 6,
          },
          {
            id: "penaltiesWon",
            name: "Pênaltis Sofridos",
            inputType: "number",
            placeholder: "Ex: 1",
            icon: <IoIosStats />,
            colSpan: 6,
          },
        ],
        isGoalkeeper
          ? [
              {
                id: "penaltiesSaved",
                name: "Pênaltis Def.",
                inputType: "number",
                placeholder: "Ex: 1",
                icon: <TbShieldCancel />,
                colSpan: 4,
              },
              {
                id: "xG",
                name: "xG",
                inputType: "number",
                placeholder: "Ex: 0.85",
                icon: <IoIosStats />,
                colSpan: 4,
              },
              {
                id: "xA",
                name: "xA",
                inputType: "number",
                placeholder: "Ex: 0.40",
                icon: <IoIosStats />,
                colSpan: 4,
              },
            ]
          : [
              {
                id: "xG",
                name: "xG",
                inputType: "number",
                placeholder: "Ex: 0.85",
                icon: <IoIosStats />,
                colSpan: 6,
              },
              {
                id: "xA",
                name: "xA",
                inputType: "number",
                placeholder: "Ex: 0.40",
                icon: <IoIosStats />,
                colSpan: 6,
              },
            ],
        [
          {
            id: "preAssists",
            name: "Pré-Assistências",
            inputType: "number",
            placeholder: "Ex: 1",
            icon: <IoIosStats />,
            colSpan: 4,
          },
          {
            id: "keyPasses",
            name: "Passes Imp.",
            inputType: "number",
            placeholder: "Ex: 2",
            icon: <IoIosStats />,
            colSpan: 4,
          },
          {
            id: "penaltiesCommitted",
            name: "Pênaltis Com.",
            inputType: "number",
            placeholder: "Ex: 0",
            icon: <IoIosStats />,
            colSpan: 4,
          },
        ],
      ],
    },
    {
      title: "Disciplina e Substituição",
      fields: disciplineFields,
    },
  ];
};
