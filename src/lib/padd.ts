/**
 * EIA PADD (Petroleum Administration for Defense District) regions by state. EIA publishes weekly retail diesel prices
 * for each PADD and for the US (PLAN.md 5.8); fuel purchases are compared within their region, because diesel in the
 * Gulf Coast routinely costs 25¢ less than on the East Coast.
 */
export type Padd = "PADD1" | "PADD2" | "PADD3" | "PADD4" | "PADD5";

const STATES: Record<Padd, string[]> = {
  PADD1: ["ME", "NH", "VT", "MA", "RI", "CT", "NY", "NJ", "PA", "DE", "MD", "DC", "VA", "WV", "NC", "SC", "GA", "FL"],
  PADD2: ["IL", "IN", "OH", "MI", "WI", "MN", "IA", "MO", "KS", "NE", "ND", "SD", "OK", "KY", "TN"],
  PADD3: ["TX", "LA", "MS", "AL", "AR", "NM"],
  PADD4: ["CO", "UT", "WY", "MT", "ID"],
  PADD5: ["CA", "OR", "WA", "NV", "AZ", "AK", "HI"],
};

const BY_STATE = new Map(Object.entries(STATES).flatMap(([p, ss]) => ss.map((s) => [s, p as Padd])));

export function paddOfState(state: string | null | undefined): Padd | null {
  return BY_STATE.get((state ?? "").trim().toUpperCase()) ?? null;
}

/** SQL CASE expression mapping a state column to its PADD (null when unknown). `col` must be a trusted identifier. */
export function paddSql(col: string) {
  const arms = Object.entries(STATES).map(([p, ss]) => `when upper(${col}) in (${ss.map((s) => `'${s}'`).join(",")}) then '${p}'`);
  return `(case ${arms.join(" ")} end)`;
}
