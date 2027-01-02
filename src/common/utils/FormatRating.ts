export const formatRating = (value: string): string => {
  const digits = value.replace(/\D/g, "");
  if (!digits) {
    return "";
  }

  if (digits.startsWith("10")) {
    if (digits.length === 2) {
      return "10";
    }
    return "10.0";
  }

  if (digits.length === 1) {
    return digits;
  }
  if (digits.length === 2) {
    return `${digits[0]}.${digits[1]}`;
  }
  return `${digits[0]}.${digits.slice(1, 3)}`;
};

export const formatExpectedStat = (value: string): string => {
  const digits = value.replace(/\D/g, "").slice(0, 4);
  if (!digits) {
    return "";
  }
  if (digits.length === 1) {
    return digits;
  }
  if (digits.length === 2) {
    return `${digits[0]}.${digits[1]}`;
  }
  if (digits.length === 3) {
    return `${digits[0]}.${digits.slice(1, 3)}`;
  }
  return `${digits.slice(0, 2)}.${digits.slice(2, 4)}`;
};

export const formatDistanceKm = (value: string): string => {
  const digits = value.replace(/\D/g, "").slice(0, 3);
  if (!digits) {
    return "";
  }
  if (digits.length === 1) {
    return digits;
  }
  if (digits.length === 2) {
    return `${digits[0]}.${digits[1]}`;
  }
  return `${digits.slice(0, 2)}.${digits[2]}`;
};
