export const newPasswordLimits = { minLength: 8, maxLength: 15 } as const;
export const newPasswordHint = `Use ${newPasswordLimits.minLength}–${newPasswordLimits.maxLength} characters.`;

// Existing accounts can still sign in with passwords created under the previous limit.
export const loginPasswordLimits = { maxLength: 128 } as const;
