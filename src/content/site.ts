/**
 * Facts about the company used across the public site, legal pages, emails and help. The product name and domain
 * are still an open decision (PLAN.md 17.2, decision 1), so the addresses come from the environment, with
 * placeholders for development.
 */
export const COMPANY = "Deep Cluster LLC";
export const PRODUCT = "Deep Cluster";
export const SUPPORT_EMAIL = process.env.SUPPORT_EMAIL || "support@deepcluster.example";
export const PRIVACY_EMAIL = process.env.PRIVACY_EMAIL || SUPPORT_EMAIL;
/** Business hours for support replies (US Central), as stated on the site and in the app. */
export const SUPPORT_HOURS = "Monday to Friday, 7 am to 6 pm Central";
/** Target first reply, in business hours, by plan (Scale and above get priority support, PLAN.md 16.1). */
export const SUPPORT_RESPONSE = { standard: "one business day", priority: "four business hours" } as const;
