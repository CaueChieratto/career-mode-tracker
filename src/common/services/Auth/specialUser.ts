/**
 * Retorna o UID privilegiado normalizado de VITE_SPECIAL_USER_ID,
 * ou null quando ausente, vazio ou composto apenas por espaços.
 */
export function getNormalizedSpecialUserId(
  rawSpecialUserId: unknown = import.meta.env.VITE_SPECIAL_USER_ID,
): string | null {
  if (typeof rawSpecialUserId !== "string") {
    return null;
  }
  const trimmed = rawSpecialUserId.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Compara o UID autenticado com VITE_SPECIAL_USER_ID de forma fail-closed:
 * valores ausentes, vazios ou apenas espaços nunca concedem privilégio.
 */
export function isSpecialUserUid(
  uid: unknown,
  rawSpecialUserId: unknown = import.meta.env.VITE_SPECIAL_USER_ID,
): boolean {
  if (typeof uid !== "string") {
    return false;
  }
  const normalizedUid = uid.trim();
  const normalizedSpecialUid = getNormalizedSpecialUserId(rawSpecialUserId);
  if (!normalizedUid || !normalizedSpecialUid) {
    return false;
  }
  return normalizedUid === normalizedSpecialUid;
}
