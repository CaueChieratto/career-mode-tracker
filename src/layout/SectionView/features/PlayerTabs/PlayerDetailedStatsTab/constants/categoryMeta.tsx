import React from "react";
import {
  FaBolt,
  FaBullseye,
  FaChartBar,
  FaExclamationTriangle,
  FaHands,
  FaMagic,
  FaRunning,
  FaShieldAlt,
} from "react-icons/fa";
import { CardCategory } from "../../../ClubTabs/BestPlayersTab/constants/statConfigs";

export type CategoryMeta = {
  id: CardCategory;
  label: string;
  icon: React.ReactNode;
};

export const STAT_CATEGORIES_ORDER: CategoryMeta[] = [
  { id: "geral", label: "Geral", icon: <FaChartBar /> },
  { id: "ataque", label: "Ataque", icon: <FaBullseye /> },
  { id: "criacao", label: "Criação", icon: <FaMagic /> },
  { id: "conducoes", label: "Conduções", icon: <FaRunning /> },
  { id: "defesa", label: "Defesa", icon: <FaShieldAlt /> },
  { id: "goleiro", label: "Goleiro", icon: <FaHands /> },
  { id: "fisico", label: "Físico", icon: <FaBolt /> },
  { id: "disciplina", label: "Disciplina", icon: <FaExclamationTriangle /> },
];

export const MODALITY_OPTIONS = [
  { id: "totals", label: "Totais" },
  { id: "perGame", label: "Por Jogo" },
  { id: "per90", label: "Por 90'" },
  { id: "frequency", label: "Frequência" },
] as const;

export type ModalityFilter = (typeof MODALITY_OPTIONS)[number]["id"];
