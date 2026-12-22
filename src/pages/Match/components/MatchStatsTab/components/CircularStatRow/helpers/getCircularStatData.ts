type Params = {
  success: number;
  total: number;
};

export function getPercentage({ success, total }: Params): number {
  if (!Number.isFinite(total) || total <= 0) return 0;
  if (!Number.isFinite(success) || success <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((success / total) * 100)));
}
