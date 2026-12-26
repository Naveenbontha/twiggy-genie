const num = (name: string, fallback: number) => {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`${name} must be a positive number`);
  return n;
};

/** Business limits. Read lazily so tests can override the environment. */
export const config = {
  /** Above this total (INR) an order needs a second, explicit confirmation. */
  highValueLimit: 2000,
  maxQuantityPerDish: 20,
  get confirmationTtlSeconds() { return num("CONFIRMATION_TTL_SECONDS", 600); },
  /** Seconds an order spends in each lifecycle stage. */
  get simStepSeconds() { return num("SIM_STEP_SECONDS", 30); },
  /** Average rider speed used for travel time. */
  get riderKmPerHour() { return num("RIDER_KM_PER_HOUR", 20); },
};
