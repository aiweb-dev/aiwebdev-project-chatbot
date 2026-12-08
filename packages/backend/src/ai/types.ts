/** Reasoning-effort levels a request may carry (spec: Reasoning effort levels). */
export const EFFORTS = ["off", "low", "medium", "high"] as const;
export type Effort = (typeof EFFORTS)[number];

export const isEffort = (value: unknown): value is Effort => EFFORTS.includes(value as Effort);
