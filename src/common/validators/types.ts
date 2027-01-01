export type ValidationResult = {
  valid: boolean;
  error?: string;
};

export const okValidation = (): ValidationResult => ({ valid: true });

export const failValidation = (error: string): ValidationResult => ({
  valid: false,
  error,
});
