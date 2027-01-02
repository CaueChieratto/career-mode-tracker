import { GiSoccerBall } from "react-icons/gi";
import { IoIosStats, IoIosStopwatch } from "react-icons/io";
import { TbShieldCancel, TbTargetArrow } from "react-icons/tb";
import { Field } from "../../../../../../../../components/FormSection";
import { RefereeCard } from "../../../../../../../../ui/IconsSVG/RefereeCard";

export const AddStatsMatchFormFields = (
  homeTeam: string,
  awayTeam: string,
  isUserHome: boolean,
): { title: string; fields: Field[][] }[] => {
  const userTeam = isUserHome ? homeTeam : awayTeam;

  const createDualRow = (
    homeId: string,
    awayId: string,
    metric: string,
    homePlaceholder: string,
    awayPlaceholder: string,
    icon: React.ReactNode,
  ): Field[] => [
    {
      id: homeId,
      name: metric,
      subLabel: homeTeam,
      inputType: "number",
      placeholder: homePlaceholder,
      icon,
      showIcon: true,
      colSpan: 6,
    },
    {
      id: awayId,
      name: metric,
      subLabel: awayTeam,
      inputType: "number",
      placeholder: awayPlaceholder,
      icon,
      showIcon: true,
      colSpan: 6,
    },
  ];

  return [
    {
      title: "Geral",
      fields: [
        [
          {
            id: "userPossession",
            name: "Posse de Bola (%)",
            subLabel: userTeam,
            inputType: "number",
            placeholder: "ex: 56",
            icon: <IoIosStats />,
            showIcon: true,
            colSpan: 12,
          },
        ],
        createDualRow(
          "homeBallRecovery",
          "awayBallRecovery",
          "Recup. Bola (s)",
          "ex: 8",
          "ex: 11",
          <IoIosStopwatch />,
        ),
      ],
    },
    {
      title: "Ataque & Passes",
      fields: [
        createDualRow(
          "homeFinishings",
          "awayFinishings",
          "Finalizações",
          "ex: 6",
          "ex: 4",
          <GiSoccerBall />,
        ),
        createDualRow(
          "homeXG",
          "awayXG",
          "xG",
          "ex: 3.20",
          "ex: 0.60",
          <TbTargetArrow />,
        ),
        createDualRow(
          "homeShotAccuracy",
          "awayShotAccuracy",
          "Prec. Finalização (%)",
          "ex: 83",
          "ex: 75",
          <TbTargetArrow />,
        ),
        createDualRow(
          "homePasses",
          "awayPasses",
          "Passes",
          "ex: 214",
          "ex: 152",
          <IoIosStats />,
        ),
        createDualRow(
          "homePassAccuracy",
          "awayPassAccuracy",
          "Prec. Passes (%)",
          "ex: 86",
          "ex: 80",
          <IoIosStats />,
        ),
      ],
    },
    {
      title: "Defesa e Disciplina",
      fields: [
        createDualRow(
          "homeDefenses",
          "awayDefenses",
          "Defesas",
          "ex: 2",
          "ex: 3",
          <TbShieldCancel />,
        ),
        createDualRow(
          "homeYellowCards",
          "awayYellowCards",
          "Amarelos",
          "ex: 1",
          "ex: 1",
          <RefereeCard type="yellow" />,
        ),
        createDualRow(
          "homeRedCards",
          "awayRedCards",
          "Vermelhos",
          "ex: 0",
          "ex: 0",
          <RefereeCard type="red" />,
        ),
      ],
    },
  ];
};
