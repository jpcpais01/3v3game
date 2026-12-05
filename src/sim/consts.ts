export const TICK_RATE = 30;
export const DT = 1 / TICK_RATE;
export const sec = (s: number) => Math.max(1, Math.round(s * TICK_RATE));
