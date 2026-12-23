import CustomSelect from "../../../../../components/CustomSelect";
import Styles from "../PlayerTabs.module.css";

export type PlayerStatsViewMode = "Por Ligas" | "Por Oponentes";

const PLAYER_STATS_VIEW_OPTIONS: readonly PlayerStatsViewMode[] = [
  "Por Ligas",
  "Por Oponentes",
];

type StatsViewModeSelectProps = {
  value: PlayerStatsViewMode;
  onChange: (mode: PlayerStatsViewMode) => void;
};

const StatsViewModeSelect = ({ value, onChange }: StatsViewModeSelectProps) => {
  return (
    <div className={`${Styles.selectWrapper} swiper-no-swiping`}>
      <CustomSelect
        name="playerStatsViewMode"
        options={PLAYER_STATS_VIEW_OPTIONS}
        value={value}
        onChange={(e) => onChange(e.target.value as PlayerStatsViewMode)}
      />
    </div>
  );
};

export default StatsViewModeSelect;
