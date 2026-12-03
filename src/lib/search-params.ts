/** Reading Next.js search parameters. */
export type SP = Record<string, string | string[] | undefined>;
export const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
export const periodInput = (sp: SP) => ({ period: one(sp.period), from: one(sp.from), to: one(sp.to), end: one(sp.end) });
