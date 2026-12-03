/**
 * Terms of Service, Privacy Policy and Data Processing Agreement (PLAN.md section 12, M7).
 *
 * THESE ARE DRAFTS written from how the product actually handles data. They must be reviewed by a lawyer before the
 * first paid customer signs. Until then LEGAL_REVIEWED stays false and every legal page says it is a draft. Facts
 * stated here (retention periods, sub-processors, backups) are kept in step with the code: backups in
 * scripts/backup.ts, deletion in src/lib/org-deletion.ts, export in src/lib/data-export.ts, AI calls in src/ai/.
 */
import { COMPANY, PRIVACY_EMAIL, PRODUCT, SUPPORT_EMAIL } from "./site";

export const LEGAL_REVIEWED = false;
export const LEGAL_UPDATED = "2026-12-03";

/** Backups are kept this long (scripts/backup.ts retention), so deleted data leaves the backups within this time. */
export const BACKUP_RETENTION_DAYS = 35;

export const SUBPROCESSORS = [
  { name: "Cloud hosting provider (to be named at launch)", purpose: "Runs the application, database, backups and background jobs", location: "United States" },
  { name: "Anthropic, PBC", purpose: "Language model for the Weekly Briefing, Ask and column-mapping suggestions", location: "United States" },
  { name: "Stripe, Inc.", purpose: "Subscription payments and invoices (card details never reach Deep Cluster)", location: "United States" },
  { name: "Resend, Inc.", purpose: "Sends briefing, reminder and support emails", location: "United States" },
] as const;

export type LegalDoc = { slug: "terms" | "privacy" | "dpa"; title: string; summary: string; body: string };

const terms = `
These Terms of Service ("Terms") are an agreement between ${COMPANY} ("Deep Cluster", "we", "us") and the company that creates an account ("Customer", "you"). By creating an account or using ${PRODUCT} you accept these Terms on behalf of that company and confirm you are authorised to do so.

## 1. The service

${PRODUCT} is a web application that analyses a carrier's operating data (loads, miles, hours, fuel, maintenance and costs) and reports margins, findings and recommendations. It is a decision-support tool. It does not dispatch trucks, set rates, pay drivers, or make employment decisions, and you remain responsible for the decisions you make with it.

## 2. Accounts

- You are responsible for the people you invite and the roles you give them, and for keeping sign-in details confidential.
- Every user must be at least 18 and act for your company.
- Tell us promptly at ${SUPPORT_EMAIL} if you believe an account has been compromised.

## 3. Free pilot, plans and payment

- Each new organisation starts with a free 90-day pilot with all features. No payment details are needed for the pilot, and the pilot never turns into a paid plan without you choosing one.
- When the pilot or a paid period ends without a plan, the account keeps working for 14 days, then becomes read-only. Nothing is deleted because a pilot ends.
- Paid plans are billed in advance, monthly or yearly, through Stripe or by invoice. Prices are those shown on the [pricing page](/pricing) when you subscribe; we will give at least 30 days' notice of a price change, which takes effect at your next renewal.
- Fees are exclusive of taxes, which you pay where they apply. Fees already paid are not refundable, except where these Terms or the law say otherwise.
- You can cancel at any time from Settings → Billing; the plan then runs to the end of the period you paid for.

## 4. Your data

- You keep all rights to the data you upload or connect ("Customer Data"). You give us the right to host, copy, process and display Customer Data only to provide and support the service for you.
- We do not sell Customer Data, and we do not use it to train language models. We do not show your data to other customers. If we ever offer benchmarks across customers, they will use only aggregated, de-identified figures, and only with your separate opt-in.
- You confirm that you have the right to share the data you upload or connect, including your drivers' personal data, and that you have given any notices the law requires. The [Data Processing Agreement](/dpa) forms part of these Terms and applies to personal data in Customer Data.
- You can export all Customer Data and delete your organisation at any time from Settings → Organisation.

## 5. Connections to other systems

When you connect a dispatch, ELD, fuel card, accounting or other system, you authorise us to read data from it on your behalf, using read-only access where the system offers it. Your use of those systems is governed by your agreements with their providers, and we are not responsible for their availability or the accuracy of the data they provide.

## 6. Access by Deep Cluster staff

Our staff open your account only when you grant access from Settings → Access (for example for done-for-you set-up or support). A grant is time-limited, you can revoke it at any time, and every action taken under it is recorded in your activity log. We may also access the minimum needed to keep the service secure and running, or where the law requires it.

## 7. Acceptable use

You will not: attempt to access another customer's data; probe, scan or test the service's security without our written permission; interfere with or overload the service; reverse engineer it except where the law allows; upload malicious code; or use the service to break any law.

## 8. Findings, estimates and AI

${PRODUCT} estimates some costs from assumptions you can change in Settings → Cost model, and marks estimated figures as such. Findings and dollar figures are estimates of what the data shows, not guarantees of savings. Text written by the language model (the Weekly Briefing and Ask) is checked against the computed figures before it is shown, but you should review important figures against the underlying loads, which every screen links to.

## 9. Availability and support

We aim to keep the service available at all times except for planned maintenance, which we announce in advance where possible. Support is included in every plan; reply targets are shown on the [pricing page](/pricing). We back up the database daily and test restoring those backups regularly.

## 10. Confidentiality and security

Each party will protect the other's confidential information with at least reasonable care and use it only for this agreement. Our security measures are described on the [security page](/security) and in the Data Processing Agreement.

## 11. Warranties and disclaimers

We will provide the service with reasonable skill and care. Except as stated in these Terms, the service is provided "as is", and we disclaim all other warranties, express or implied, including fitness for a particular purpose, to the extent the law allows.

## 12. Limitation of liability

To the extent the law allows, neither party is liable for indirect, incidental, special or consequential damages, or for lost profits or revenue, and each party's total liability under these Terms is limited to the fees you paid in the 12 months before the claim. These limits do not apply to your payment obligations, to a party's breach of confidentiality, or to liability that cannot be limited by law.

## 13. Term and termination

These Terms apply while you have an account. Either party may end them for a material breach the other does not cure within 30 days of notice. When your account ends you can export your data for 30 days; after that we delete it as described in the [Privacy Policy](/privacy).

## 14. Changes

We may update these Terms. We will tell account owners by email at least 30 days before a material change takes effect. Continuing to use the service after that date means you accept the change.

## 15. General

These Terms are governed by the laws of the State of Illinois, without regard to its conflict-of-laws rules, and disputes will be heard in the state or federal courts located in Cook County, Illinois. Neither party may assign these Terms without the other's consent, except to a successor of its business. If a provision is unenforceable, the rest remains in force. Questions: ${SUPPORT_EMAIL}.
`;

const privacy = `
This policy explains what personal information ${COMPANY} ("Deep Cluster", "we") collects through ${PRODUCT} and our website, how we use it, and the choices you have.

## Two kinds of personal information

- **Account information** about the people who use ${PRODUCT}: name, email address, sign-in records, the organisations they belong to and the actions they take (the activity log). We are responsible for this information.
- **Customer Data** that a carrier uploads or connects, which can include drivers' names, internal IDs, hours of service, pay figures and locations from ELD data. The carrier decides what to share and why; we process it on the carrier's instructions under the [Data Processing Agreement](/dpa). Drivers who want to exercise privacy rights should contact their employer, and we will help the employer respond.

## What we collect and why

- **To run your account:** name, email, password (stored only as a one-way hash) or sign-in through Google or Microsoft, organisation details such as DOT and MC numbers.
- **To provide the service:** Customer Data, and the results we compute from it.
- **To bill you:** plan, billing contact and Stripe customer ID. Card details go directly to Stripe and never reach us.
- **To keep the service secure and working:** sign-in times, IP addresses in session records, error logs and the activity log.
- **To answer support requests:** what you send us, and the page you were on.

We do not sell personal information, share it for cross-context behavioural advertising, or use Customer Data to train language models. Our website does not use advertising or third-party tracking cookies; we use only the cookies needed to keep you signed in and remember your theme.

## Who we share it with

Only the service providers that help us run ${PRODUCT} (listed in the [Data Processing Agreement](/dpa)), under contracts that limit their use of the information to providing their service to us; and authorities where the law requires it. If our business is sold or merged, information would transfer under this policy.

## AI processing

The Weekly Briefing, Ask and column-mapping suggestions send the relevant figures and text to Anthropic's API, which processes them to return a response under terms that do not allow it to train models on that data. Ask sends your question and the results of the queries it runs; the briefing sends the week's computed figures and findings.

## Where it is stored and for how long

- Data is stored in the United States, encrypted in transit and at rest. Integration credentials are encrypted with a key kept outside the database.
- Customer Data is kept while your organisation's account exists. When the owner deletes the organisation, its data is removed from the live database at once and leaves our backups within ${BACKUP_RETENTION_DAYS} days.
- If an account is closed without being deleted, we keep the data for 30 days so it can be exported, then delete it.
- A record that an organisation was deleted (its name, who deleted it and when) is kept for our records, without any of its data.

## Your rights

Depending on where you live (for example California under the CCPA as amended by the CPRA, and other US states with privacy laws), you may have the right to know, access, correct, delete or obtain a copy of your personal information, and not to be discriminated against for exercising these rights. Account users can see and change their details in the app; owners can export or delete their organisation's data from Settings → Organisation. For anything else, email ${PRIVACY_EMAIL}. We will verify the request and reply within the time the law allows. You may use an authorised agent where the law permits.

## Children

${PRODUCT} is a business service and is not directed at children under 16. We do not knowingly collect their information.

## Changes and contact

We will post changes here with a new date and email account owners about material changes. Contact: ${PRIVACY_EMAIL}.
`;

const dpa = `
This Data Processing Agreement ("DPA") forms part of the Terms of Service between the Customer and ${COMPANY} ("Processor") and applies to personal data in Customer Data ("Personal Data").

## 1. Roles

The Customer is the business (controller) that decides why and how Personal Data is processed. Deep Cluster is the Customer's service provider (processor) and processes Personal Data only to provide, secure and support ${PRODUCT} on the Customer's documented instructions, which are the Terms, this DPA and the Customer's use of the product's settings.

## 2. Nature of the processing

- **Subject matter:** analytics on the Customer's trucking operations.
- **Data subjects:** the Customer's drivers, dispatchers and other staff; contacts at the Customer's customers and facilities.
- **Categories of data:** names, internal IDs, employment dates, home terminal, pay figures, hours of service, vehicle locations and times from ELD and fuel-card data, and user account details. The service does not need and asks Customers not to upload driver's licence numbers, Social Security numbers, medical or other sensitive data.
- **Duration:** for the term of the agreement and the deletion period below.

## 3. Processor obligations

The Processor will:

- process Personal Data only on the Customer's instructions, and tell the Customer if it believes an instruction breaks the law;
- not sell or share Personal Data, not use it for its own purposes or to train language models, and not combine it with data from other sources except as the service requires;
- ensure that staff who can access Personal Data are bound by confidentiality, and access a Customer's account only under a grant the Customer gives in the product (Settings → Access), which is time-limited, revocable and logged;
- help the Customer respond to requests from data subjects, and with assessments and consultations the law requires, taking into account the nature of the processing;
- make available the information needed to show compliance with this DPA, and allow reasonable audits by the Customer once a year on 30 days' notice, which may be met by providing a recent independent report where one exists.

## 4. Security

The Processor maintains at least these measures:

- tenant isolation enforced by row-level security in the database, tested automatically against every table;
- encryption in transit (TLS) and at rest; integration credentials encrypted with a key held outside the database;
- role-based access within each Customer account; an activity log of imports, exports, role changes, integration changes and staff access;
- daily backups kept for ${BACKUP_RETENTION_DAYS} days, with restores tested regularly;
- monitoring and alerting on failures, dependency updates, and least-privilege, read-only access to connected systems where they offer it.

## 5. Sub-processors

The Customer authorises the sub-processors listed below. The Processor will impose data-protection terms on each that are no less protective than this DPA, remains responsible for them, and will give at least 30 days' notice by email before adding or replacing one, during which the Customer may object; if the objection cannot be resolved, the Customer may terminate the affected service and receive a refund of prepaid fees for it.

{{SUBPROCESSORS}}

Systems the Customer chooses to connect (its dispatch, ELD, fuel-card or accounting providers) are the Customer's own providers, not sub-processors.

## 6. Security incidents

The Processor will notify the Customer without undue delay, and in any case within 72 hours of becoming aware, of a breach of security leading to unauthorised access to or disclosure of Personal Data, with the information the Customer reasonably needs to meet its own obligations, and will take reasonable steps to contain and remedy it.

## 7. Location

Personal Data is stored and processed in the United States.

## 8. Return and deletion

The Customer can export all Customer Data at any time from Settings → Organisation and can delete its organisation there, which removes Personal Data from the live database at once; it leaves backups within ${BACKUP_RETENTION_DAYS} days. If the agreement ends without deletion, the Processor deletes Customer Data 30 days after the end.

## 9. Precedence

If this DPA conflicts with the Terms, this DPA prevails for Personal Data. Questions: ${PRIVACY_EMAIL}.
`;

const subprocessorLines = SUBPROCESSORS.map((s) => `- **${s.name}:** ${s.purpose}. ${s.location}.`).join("\n");

export const LEGAL_DOCS: Record<LegalDoc["slug"], LegalDoc> = {
  terms: { slug: "terms", title: "Terms of Service", summary: "The agreement between your company and Deep Cluster.", body: terms },
  privacy: { slug: "privacy", title: "Privacy Policy", summary: "What personal information we collect, why, and your choices.", body: privacy },
  dpa: { slug: "dpa", title: "Data Processing Agreement", summary: "How we process personal data in the data you share with us.", body: dpa.replace("{{SUBPROCESSORS}}", subprocessorLines) },
};
