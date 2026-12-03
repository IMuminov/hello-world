/**
 * Help center articles (M7). Public at /help, linked from the app's help menu and from the support form. Written in
 * the plain-text format rendered by src/components/site/prose.tsx. Keep each article in step with the screens it
 * describes; tests/site.test.ts checks that every internal link points at a page that exists.
 */
import { GRACE_DAYS, PILOT_DAYS } from "@/billing/plans";
import { BACKUP_RETENTION_DAYS } from "./legal";
import { SUPPORT_HOURS, SUPPORT_RESPONSE } from "./site";

export type HelpArticle = { slug: string; title: string; summary: string; section: HelpSection; body: string };
export const HELP_SECTIONS = ["Getting started", "Your data", "Using Deep Cluster", "Account and billing"] as const;
export type HelpSection = (typeof HELP_SECTIONS)[number];

export const HELP_ARTICLES: HelpArticle[] = [
  {
    slug: "getting-started",
    section: "Getting started",
    title: "From sign-up to your first briefing",
    summary: "The five steps that take a new account to its first Weekly Briefing, usually in an afternoon.",
    body: `
A new account can explore the demo fleet straight away (choose it in the organisation menu at the top of the app). To see your own numbers, create your company and follow the checklist on the Overview page.

1. **Create your company.** Enter its name, and its DOT number if you have one. You start a free ${PILOT_DAYS}-day pilot with every feature; no card is needed.
2. **Add your loads.** Data → Imports takes a CSV or Excel export of loads (trips) from your dispatch system. Three to six months is ideal. See [Importing a load export](/help/importing-loads).
3. **Check Data Health.** Data → Data Health scores the data and lists what is missing or odd, with fixes. See [The Data Health Check](/help/data-health).
4. **Review your cost model.** Settings → Cost model holds driver pay, fuel, insurance, truck payments and overhead. The defaults are industry averages; your own figures make margins exact. See [The cost model](/help/cost-model).
5. **Read your first briefing.** It is written and emailed as soon as your first loads are in, without waiting for Monday. After that a new one arrives every Monday morning.

Then, when you are ready, connect your ELD and fuel cards (Data → Connections) to add real fuel cost, idle time and truck days, and invite your team (Settings → Team). If you would rather we did the set-up, see [Having Deep Cluster set it up](/help/done-for-you).
`,
  },
  {
    slug: "importing-loads",
    section: "Your data",
    title: "Importing a load export",
    summary: "Upload a CSV or Excel file of loads, fuel purchases, trucks, drivers or expenses.",
    body: `
Data → Imports takes a CSV or Excel export from any dispatch system, fuel card or accounting package. Nothing is saved until you have seen a preview.

## What to export

From your dispatch system, export loads (sometimes called trips or orders) for the last three to six months with, where you have them: load number, customer, pickup and delivery city and state, pickup and delivery dates, truck and driver, loaded and empty miles, linehaul, fuel surcharge and accessorial charges, and driver pay. Missing columns are fine: miles can be estimated from cities, and costs from the cost model; the app labels anything estimated.

## Mapping columns

After you upload a file, Deep Cluster suggests which of your columns means what. Check the suggestions, change any that are wrong, and continue. The mapping is saved for that source, so next time the same export is mapped in one click.

## Preview and problems

The preview shows every row and any problems: unreadable dates, missing required values, duplicate load numbers, odd unit numbers. You can download the problem rows as a CSV, fix them in your system or the file, and import again. Rows are matched on their load number, so importing the same file twice does not create duplicates.

## Limits

Files up to 25 MB and 250,000 rows. Export a shorter period and import it in parts if yours is larger.

## Doing this automatically

Most dispatch systems can email a scheduled report. Data → Connections gives each source a private email address; reports sent there are imported with the saved mapping every night. See [Connecting your systems](/help/connections).
`,
  },
  {
    slug: "data-health",
    section: "Your data",
    title: "The Data Health Check",
    summary: "What the score means and how to fix what it finds.",
    body: `
Data → Data Health scores your data from 0 to 100 and lists each problem it found, how many rows it affects, and what to do about it. Typical findings: loads without miles, duplicate loads, truck unit numbers on fuel purchases that do not match any truck, fuel purchases larger than a tank, and long gaps in the data.

Unknown fuel-card units can be linked to the right truck from this page in a click; the link is remembered for future imports.

A low score does not stop anything working. It tells you which numbers to trust less until the data is fixed: margins that rely on estimated miles or costs are labelled as estimates throughout the app.
`,
  },
  {
    slug: "cost-model",
    section: "Your data",
    title: "The cost model, and estimated against actual costs",
    summary: "How each cost on a load is worked out, and how to make it exact.",
    body: `
Few carriers record every cost per load, so Deep Cluster uses the real figure where your data has it and an assumption from your cost model where it does not.

- **Driver pay:** from the load if your export includes it, otherwise the cost model's rate per mile, plus benefits as a percentage.
- **Fuel:** each truck's miles per gallon and the price it paid, from ELD and fuel-card data; otherwise the cost model's MPG and diesel price.
- **Maintenance and tires:** spread from your maintenance records when you have them, otherwise a rate per mile.
- **Tolls:** from toll expenses linked to loads, otherwise a rate per mile.
- **Fixed costs:** truck payments, insurance, permits and overhead per truck per day, charged to loads by the days they take.

Settings → Cost model shows every assumption with its default (from industry averages) and lets owners and admins change them. Saving recalculates every margin in the app. Each load's page shows which of its costs were actual and which were estimated.
`,
  },
  {
    slug: "connections",
    section: "Your data",
    title: "Connecting your ELD, fuel cards and other systems",
    summary: "Direct connections, scheduled email file drops, Google Sheets and uploads.",
    body: `
Data → Connections lists the systems Deep Cluster supports and the ways each can connect. Every system can connect at least by file.

- **Direct connection** (Motive and Samsara today, in beta): paste a read-only API key from the provider. Vehicles, drivers, daily miles, engine and idle hours, fuel and hours of service sync every night from 1 am your time. Direct connections come with the Growth plan and above.
- **Scheduled email file drop:** the system emails its report to a private address we give you, and the saved column mapping imports it automatically.
- **Google Sheet link:** share a sheet's link and it is read every night.
- **File upload:** any export, through Data → Imports.

Each connection's page lists every sync with what it brought in. If a connection fails, the page says why, and our team is alerted too. Disconnecting stops syncing and keeps the data already imported.

Do not see your system? Use "Request a system" on the Connections page; requests decide which direct connections we build next.
`,
  },
  {
    slug: "done-for-you",
    section: "Your data",
    title: "Having Deep Cluster set it up",
    summary: "Give our team time-limited access to connect systems and map your files for you.",
    body: `
Set-up help is included in every plan. If you would rather not do the imports and connections yourself, an owner or admin can grant our team access from Settings → Deep Cluster access.

- Choose how long the access lasts and say what you need (for example "connect our Samsara and map the TMS export").
- While we work in your account, everyone in it sees a banner, and every action we take is recorded in Settings → Activity log.
- You can revoke the access at any time; it also ends by itself when the time runs out.

Our team can only open accounts that have granted access.
`,
  },
  {
    slug: "margins",
    section: "Using Deep Cluster",
    title: "How margins are calculated",
    summary: "Revenue, costs, empty miles and round-trip margin.",
    body: `
Every margin in the app comes from one model, so the Overview, Profitability, Lanes, Insights, the briefing and Ask always agree.

- **Revenue** is linehaul plus fuel surcharge plus accessorials, dated by delivery.
- **Costs** are explained in [The cost model](/help/cost-model). The empty miles and waiting time before a load's pickup are charged to that load, because the truck had to get there.
- **Margin** is revenue minus those costs; **operating ratio** is costs divided by revenue.
- **Round-trip margin** (on Lanes) also counts what it costs to get the truck to its next load after delivering. A lane can look good one way and lose money once the empty run home is counted.

Every number links through to the loads behind it, and each load's page shows its costs step by step.
`,
  },
  {
    slug: "insights",
    section: "Using Deep Cluster",
    title: "Insights and their dollar figures",
    summary: "What the Insight Engine looks for, how impact is estimated, and what the statuses do.",
    body: `
The Insight Engine checks the last 90 days every night for problems such as lanes that lose money on the round trip, markets where trucks wait for a reload, customers who pay below the fleet's rate or pay late, dispatchers or trucks with high empty miles, idle and fuel economy outliers, expensive fuel stops and unbilled detention.

Each insight says what was found, the evidence, an estimate of what it costs per month, how that was estimated, a recommended action and how confident the estimate is. Estimates that rely on assumed costs are labelled.

## Statuses

- **Acknowledge:** you have seen it and are working on it.
- **Done:** you have acted. Later runs show how much of the cost has gone.
- **Dismiss** with a reason: it is hidden, and the same insight comes back only if the problem grows well beyond its size when you dismissed it.

Problems that are no longer found are marked resolved automatically.
`,
  },
  {
    slug: "weekly-briefing",
    section: "Using Deep Cluster",
    title: "The Weekly Briefing",
    summary: "What is in it, when it arrives and how the numbers are checked.",
    body: `
The Weekly Briefing is a one-page summary of the last complete week: the headline numbers against the week before, the biggest findings in dollars, and what to do about them. It is written every Monday morning in your organisation's time zone and emailed to everyone in the organisation who has not turned it off.

The text is written by a language model from a snapshot of the week's computed figures. Before it is shown or sent, every number in the text is checked against that snapshot; if a figure does not match, the briefing is rewritten, and if it still does not match, a plain template is used instead. "Where the numbers come from" on each briefing lists the figures behind it.

To stop receiving the email, use the switch on the Briefings page. Your first briefing is written as soon as your first loads are imported.
`,
  },
  {
    slug: "ask",
    section: "Using Deep Cluster",
    title: "Asking questions",
    summary: "How Ask answers, what it can and cannot do, and its limits.",
    body: `
Ask answers questions about your fleet in plain English, such as "Which customers had the worst margin per mile last quarter?" or "How did empty miles change in October for dispatcher Lee?". Answers come with tables and charts, links to the screens behind them and the steps taken.

Ask never calculates numbers itself: it runs the same queries as the dashboards and explains the results. When a question needs data or a measure Deep Cluster does not have, it says so instead of guessing, and the question is logged under Settings → Copilot so we know what to add.

Ask comes with the Growth plan and above. Each organisation has a monthly allowance and each person a daily number of questions; the page says when a limit is reached.
`,
  },
  {
    slug: "operations",
    section: "Using Deep Cluster",
    title: "Utilization, Fuel & Idle and Detention",
    summary: "The operations modules and the data they need.",
    body: `
The operations modules need data from your ELD and fuel cards, and stop times on loads. Without that data, each page says what to connect.

- **Utilization:** each truck's days moving, waiting, without a driver and in the shop; miles and revenue per truck per week; hours-of-service use.
- **Fuel & Idle:** idle hours and what they cost, fuel economy by truck model and by truck, the price paid for diesel against the fleet's own purchases the same week in the same region, by driver and by fuel-stop chain, and fuel-card anomalies.
- **Detention:** time on site at each facility, detention earned under each customer's terms, and how much of it was billed.

These modules come with the Growth plan and above.
`,
  },
  {
    slug: "team-and-roles",
    section: "Account and billing",
    title: "Team members and roles",
    summary: "Who can do what, and how to invite people.",
    body: `
Every plan includes unlimited users. Owners and admins invite people from Settings → Team and choose their role.

- **Viewer:** sees everything except driver pay and personal details, and can use Ask.
- **Member:** as viewer, and can update insight statuses.
- **Admin:** as member, and can see driver pay, import data, manage connections, edit the cost model, invite people and grant Deep Cluster access, choose a plan and export all data.
- **Owner:** as admin, and can change the organisation's details and delete the organisation.
`,
  },
  {
    slug: "billing",
    section: "Account and billing",
    title: "The pilot, plans and billing",
    summary: "What happens when the pilot ends, how plans are chosen and how to pay.",
    body: `
Every organisation starts with a free ${PILOT_DAYS}-day pilot with all features. We email the owners 30, 14, 7 and 1 days before it ends.

To continue, an owner or admin chooses a plan in Settings → Billing. Plans are priced by fleet size (see [Pricing](/pricing)); you can choose a higher plan for its features. Payment is by card through Stripe, monthly or yearly (a year costs ten months). For an invoice, contact support.

If the pilot ends without a plan, everything keeps working for ${GRACE_DAYS} more days. After that the account is read-only: every page, insight and briefing stays visible and can be exported, but imports, syncs, insight runs and new briefings stop until a plan is chosen. Nothing is deleted.

Card details, invoices and cancellation are handled in the Stripe billing portal, opened from Settings → Billing. A cancelled plan runs to the end of the period you paid for.
`,
  },
  {
    slug: "export-and-delete",
    section: "Account and billing",
    title: "Exporting and deleting your data",
    summary: "Download everything, or delete the organisation.",
    body: `
## Export

Settings → Organisation → Your data downloads a ZIP file with one CSV per table: your loads, fuel, trucks, drivers, customers and everything Deep Cluster produced from them (insights, briefings, Ask conversations, the activity log). Stored API keys and private drop addresses are left out. Owners and admins can export at any time, including when the account is read-only. Each export is recorded in the activity log.

## Delete

The owner can delete the organisation from the same page. This cancels any subscription, removes all its data from the live database at once, and cannot be undone; the data leaves our backups within ${BACKUP_RETENTION_DAYS} days. People's user accounts remain, without access to the deleted organisation. A record that the organisation was deleted, and by whom, is kept without any of its data.
`,
  },
  {
    slug: "support",
    section: "Account and billing",
    title: "Getting help",
    summary: "How to reach support and how quickly we reply.",
    body: `
In the app, open the help menu (the question mark at the top right) and choose **Contact support**. Say what you were trying to do; the form sends the page you were on, so we can see what you saw. You can follow your requests and our replies on the same page, and replies are emailed to you too.

We answer ${SUPPORT_HOURS}. Our target for a first reply is ${SUPPORT_RESPONSE.standard}, and ${SUPPORT_RESPONSE.priority} on the Scale and Enterprise plans.

Support is included in every plan: help with set-up, connections and column mappings, and questions about how a number was calculated. If we need to look inside your account, we will ask you to grant access (see [Having Deep Cluster set it up](/help/done-for-you)).
`,
  },
];

export const helpArticle = (slug: string) => HELP_ARTICLES.find((a) => a.slug === slug);
