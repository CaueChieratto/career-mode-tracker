import React, { useState } from "react";
import { resolveCountryFlagCode } from "../../common/constants/FIFA_COUNTRY_CODES";
import { AVAILABLE_FLAG_CODES, ISO_ALPHA3_TO_ALPHA2 } from "./flagCodes";

export interface LazyFlagProps {
  code: string;
  className?: string;
  style?: React.CSSProperties;
  fallback?: React.ReactNode;
  title?: string;
  alt?: string;
}

const resolveLocalFlagFilename = (code: string): string | null => {
  const trimmed = code.trim();
  if (!trimmed) return null;

  const fifaResolved = resolveCountryFlagCode(trimmed);
  const candidateUpper = fifaResolved.toUpperCase();
  const alpha2OrSubdivision =
    ISO_ALPHA3_TO_ALPHA2[candidateUpper] ?? candidateUpper.toLowerCase();

  return AVAILABLE_FLAG_CODES.has(alpha2OrSubdivision)
    ? alpha2OrSubdivision
    : null;
};

export const LazyFlag: React.FC<LazyFlagProps> = ({
  code,
  className,
  style,
  fallback = null,
  title,
  alt,
}) => {
  const [failedCode, setFailedCode] = useState<string | null>(null);

  if (!code) {
    return null;
  }

  const fileCode = resolveLocalFlagFilename(code);
  if (!fileCode || failedCode === fileCode) {
    return <>{fallback}</>;
  }

  return (
    <img
      src={`/flags/${fileCode}.svg`}
      className={className}
      style={style}
      title={title}
      alt={alt ?? title ?? ""}
      loading="lazy"
      decoding="async"
      onError={() => setFailedCode(fileCode)}
    />
  );
};

export default LazyFlag;
