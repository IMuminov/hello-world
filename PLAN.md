# Deep Cluster — Product & Build Plan

**Status:** v1.1 plan, December 2026. Build progress by milestone is tracked in [docs/STATUS.md](docs/STATUS.md).
**Audience:** the owner (to steer and edit) and the engineer/model that will build the app (to implement from).
**Rule for the builder:** this document is the source of truth. If something here is ambiguous or turns out to be wrong, change this file in the same pull request as the code, so the plan and the product never drift apart.

---

## 1. Summary

Deep Cluster is the **analytics and AI department for small and mid-size trucking carriers**, delivered as a web app.

A carrier with 20–500 trucks has its data scattered across a TMS (loads and revenue), an ELD/telematics system (miles, hours, idle, fuel economy), fuel cards (purchases), and accounting (real costs). Nobody on staff has time to join them. As a result most carriers cannot answer basic questions with confidence: *Which lanes, customers, trucks and drivers actually make money? Where should we send the truck next? What is our true cost per mile this week?*

Deep Cluster connects those systems, computes one consistent set of numbers, and then does what a good analyst would do: points at the specific problems, estimates what each one costs in dollars, and recommends what to change.

The original business plan described a general AI consultancy serving SMEs, retail, education and logistics, billed by the hour. This plan narrows it to **one industry (trucking/logistics), one product (a SaaS platform), and one buyer (the owner or operations lead of a for-hire carrier)**, with expert services layered on top.

---

## 2. What changed from the original business plan

| Topic | Original plan (2022) | This plan | Why |
|---|---|---|---|
| Industries | SMEs, retail, education, logistics | **Trucking carriers only** | Owner's decision. Depth in one vertical beats breadth. |
| Offer | Six hourly services (data analytics, data science, "full package AI", preliminary assessment, operations automation, security automation) | **One software platform** with modules, sold with support | Hourly consulting does not scale and cannot be "shipped to clients". The services become product features (see mapping below). |
| Pricing | $68–$139 per hour; $500–$10,000 per automation project | **Subscription by fleet size**, after a free three-month pilot | Matches how carriers already buy software (section 4.3). |
| Security automation | Generic cybersecurity threat detection | **Freight fraud and counterparty risk** (broker/carrier vetting, double-brokering signals) | Generic cybersecurity is a different business. Freight fraud is the security problem carriers actually have. |
| Marketing | Facebook, Instagram, Twitter, coupons, flyers, generic AI trade shows | LinkedIn, trucking trade press and shows, customer referrals, ELD/TMS marketplaces | Carrier owners do not buy analytics from flyers or holiday coupons. |
| Team | 8 people in year 1 (incl. HR manager, admin assistant), 23 by year 5 | Lean: founder + a builder + part-time help until revenue supports more | The product can be built by a very small team; overhead roles come later. |
| Financials | $1.08M year-1 revenue at 100% gross margin | Rebuild bottom-up from trucks under contract (section 16.4) | The original numbers assumed billable hours and no cost of delivery. |
| Technology | "AWS, GCP, Kubernetes, Docker" | A simple, boring web stack (section 11) | Kubernetes is unnecessary at this stage. |

**Mapping of the old services into the product**

| Old service | Where it lives now |
|---|---|
| Preliminary Assessment | **Data Health Check**: automatic on first import. Data quality score, outliers, gaps, first findings. Also used as the free sales hook. |
| Data Analytics | **Dashboards and Profitability Explorer** (descriptive and diagnostic). |
| Data Science | **Insight Engine and forecasts** (predictive and prescriptive). |
| Full Package AI | **Weekly Briefing and Copilot**: findings and recommended actions in plain language. |
| Operations Automation | **Document and back-office automation** (rate confirmations, BOLs, detention claims), later phase. |
| Security Automation | **Counterparty risk and fraud signals**, later phase. |

**Removed entirely:** retail and education use cases, generic cybersecurity, coupons and printed materials, consumer social media, POS-data analytics, the general "help with any business issue" promise.

---

## 3. Product definition

### 3.1 Ideal customer

- US for-hire carrier, truckload (dry van, reefer, flatbed), **20–500 power units**.
- Has a TMS and an ELD, uses fuel cards, keeps books in QuickBooks or similar.
- Has no analyst. Reporting is done by the owner, a dispatcher or the bookkeeper in spreadsheets.
- **Nationwide from day one.** No region, TMS or ELD is assumed. The product must work for a carrier whatever systems it runs, which is why flexible integration (section 8.3) is a core requirement and not a later add-on.
- Test every early decision against "would a carrier's owner use this on Monday morning?".

Out of scope for now: freight brokers and 3PLs, shippers, owner-operators with fewer than about 10 trucks, LTL networks, private fleets, last-mile.

### 3.2 Users

| Persona | What they need | Main screens |
|---|---|---|
| **Owner / GM** | Am I making money, where am I losing it, what should I change this week | Overview, Weekly Briefing, Insights |
| **Operations / dispatch manager** | Which loads and lanes to favour, which trucks are under-used, where drivers are stuck | Lanes, Trucks, Utilization, Detention |
| **Safety / compliance manager** | HOS violations, risky drivers, CSA exposure | Safety |
| **Accounting / back office** | Cost per mile, customer profitability, slow payers, fuel spend | Customers, Fuel, Costs |
| **Deep Cluster operator** (internal: the owner and later support staff) | Set up a client's integrations and mappings on their behalf, tune their cost model, answer support requests | Operator Console, Connections, Imports, Cost Model |

### 3.3 Positioning

The research in section 4 shows three kinds of incumbents, each seeing only part of the picture:

- **TMS vendors** bundle profitability reports, but only inside their own TMS. A carrier has to switch TMS to get them.
- **ELD/telematics vendors** (Motive, Samsara, Geotab) now have AI assistants, but those only know telematics and safety data. They do not see revenue or accounting.
- **Rate-intelligence vendors** (DAT, SONAR, Truckstop) know the market but not the carrier's own costs.

**Deep Cluster's position: the TMS-agnostic, cross-system layer.** It does not replace the TMS, the ELD or the accounting system. It sits on top of all of them and is the only place where revenue, miles, hours, fuel and cost meet.

Two consequences for the build:

1. **Never build TMS features** (dispatch board, invoicing, driver settlements, load booking). The moment the product needs data entry by dispatchers, it competes with the TMS and loses.
2. **A chat box is not the differentiator.** Every telematics vendor has one. The differentiators are the joined data, the dollar-valued findings, and the fact that it connects to whatever the carrier already runs.

### 3.4 Product principles

1. **Every number is traceable.** Any KPI can be clicked through to the loads, fuel transactions or log days behind it. Carriers will not trust a number they cannot check.
2. **Findings are in dollars.** "Idle is 31%" is a statistic. "Idle above fleet median cost about $18,400 last month, 60% of it from 12 trucks" is a finding.
3. **Recommend, don't just report.** Each finding ends with a specific action and an owner.
4. **Works on bad data.** Real carrier data is messy. Show a data quality score, say what is missing, and degrade gracefully instead of showing wrong numbers.
5. **Useful in the first hour.** A CSV export of loads must be enough to produce a first set of findings. Integrations deepen the picture later.
6. **The AI never invents numbers.** All figures come from the metrics layer; the language model only selects, explains and prioritises them (section 10).

---

## 4. Market research (December 2026)

Figures below come from web research done for this plan. Many prices come from vendor pages or software directories and were not independently verified; items marked *(unverified)* should be checked before being quoted to anyone.

### 4.1 Competitors

| Group | Examples | What they offer | Limitation for our customer |
|---|---|---|---|
| TMS with analytics | McLeod (MPact suite), Datatruck, TenTrucks, PCS, Alvys, Truckbase, Rose Rocket | Profit per load/truck/lane, some AI alerts and natural-language BI | Locked to that TMS. McLeod's lane-margin module was announced but not shipped as of the sources found. Datatruck and TenTrucks target 5–50 trucks. |
| Telematics AI | Motive (Atlas), Samsara (Assistant), Geotab (Ace) | Natural-language questions over telematics and safety data | No load revenue, no accounting. |
| Rate intelligence | DAT iQ, FreightWaves SONAR, Truckstop Rate Insights, Greenscreens | Market rates and lane trends | No view of the carrier's own costs. Mostly priced and built for brokers. |
| Dedicated profitability tools | Vektor Profit Engine, Fleet Rabbit | Per-load P&L, lane ranking, cost per mile from multiple sources | Closest to this concept. Small, details unverified. Worth a hands-on look before launch. |
| AI operations agents | FleetWorks, HappyRobot, Optimal Dynamics, PCS Cora | AI dispatch, voice agents, load acceptance | Automate tasks rather than explain the business; mostly broker-side or enterprise. |
| Generic BI consultants | Power BI freelancers | Custom dashboards | No product, no trucking data model, rebuilds from zero for each client. |

### 4.2 The gap

- No well-funded standalone "analytics department" product was found for the 20–500 truck segment.
- A BeyondTrucks survey reported by Transport Topics found 52% of fleets lacked the data they needed for decisions even when it existed somewhere in their systems.
- Cost per mile is commonly estimated rather than tracked. ATRI put the 2025 industry average at **$2.336 per mile** with margins near break-even, so small percentage improvements matter.
- QuickBooks does not give per-truck or per-lane profit without manual class tracking; carriers export to spreadsheets.

### 4.3 Pricing norms in the segment

| Category | Typical price |
|---|---|
| Small-fleet TMS | Fleet-size bands, about $15–45 per truck per month ($99–$540 per month total) |
| Telematics | About $25–50 per vehicle per month, multi-year contracts |
| Rate data | About $25–370 per user per month; enterprise by quote |
| AI add-ons | Flat $99–399 per month per agent |

Implication: an analytics layer priced at roughly **$10–25 per truck per month**, sold in fleet-size bands with unlimited users, fits what buyers expect (section 16.1).

### 4.4 Industry economics and regulation

Figures are mostly from trade-press coverage of the primary reports. Check the primary source before quoting any of them to a customer.

**Cost structure** (ATRI *Operational Costs of Trucking*, 2026 update covering 2025)

| Item | $ per mile |
|---|---|
| Driver wages | 0.818 |
| Driver benefits | 0.210 |
| Fuel | 0.482 |
| Truck and trailer payments | 0.404 |
| Repair and maintenance | 0.215 |
| Insurance | 0.106 |
| Tires | 0.050 |
| Tolls | 0.043 |
| Permits | 0.008 |
| **Total** | **2.336** (record high, up 3.4%) |

- Average deadhead is 16.5% of miles (excluding tankers); one large public carrier reports about 12%.
- Average truckload operating margin was 0.4%; refrigerated 0.6%; flatbed −0.5%. The typical carrier is at break-even.
- Small fleets pay more than large ones: about $0.09 per mile more for fuel and about $0.11 per mile more for maintenance between the smallest and largest size bands.
- Average truck runs about 86,000 miles a year (about 1,650 a week); about 10% of trucks sit without a driver.
- For-hire driver turnover was 44% in 2025, and about 71% at the largest truckload fleets.

These numbers pre-fill the default cost model (section 6) and set the scale for impact estimates (section 9).

**What the levers are worth** (order-of-magnitude, per truck per year)

| Lever | Evidence | Rough value |
|---|---|---|
| Idle reduction | About 0.8 gallons per idle hour; 1,000–1,800 gallons a year per sleeper truck (NACFE) | $3,500–$6,000 |
| Fuel purchasing | Small-versus-large fleet fuel cost gap of $0.088 per mile | Up to about $7,500 |
| Deadhead | Each percentage point is about 1% of cost | About $2,000 per point |
| Detention | 39% of stops were detained in 2023; industry cost put at $11.5–15 billion (ATRI) | Carrier-specific; measure unbilled hours |
| Maintenance | Fleet-size gap of $0.106 per mile | Up to about $9,000 |

At a margin of 0.4%, a carrier with 150 trucks that recovers even $1,000 per truck per year adds $150,000 of profit. That is the sales argument, and it is why insights must carry dollar values.

**Market in 2025–2026**

- After a long freight recession, rates are recovering, driven mainly by carriers leaving the market and a diesel price spike rather than by demand. Tender rejections averaged 14.5% in Q3 2026 against 5.3% a year earlier.
- The number of property carriers with authority fell 11.4% from December 2022 to December 2025. There were 221 small-carrier bankruptcy filings in 2026 through late October.
- **Fuel prices are the industry's number-one concern** in ATRI's 2026 survey, followed by lawsuit abuse, CSA, insurance cost and the driver shortage. Artificial intelligence entered the list at number seven; driver retention is tenth. This supports building the Fuel and Idle module early.
- About 97% of the 500,000-plus for-hire carriers run fewer than 20 trucks, which suggests on the order of 15,000 carriers with 20 or more. That is an inference; the FMCSA census file can give an exact count by fleet size and should be used to size the market and build a prospect list.

**Fraud and regulation affecting customers**

- Cargo theft losses were estimated at $725 million in 2025, up 60% (CargoNet). Double brokering is estimated to affect $500–700 million of freight a year.
- FMCSA's new registration system went live in May 2026 with tighter identity verification. MC numbers are still issued for now.
- English-proficiency enforcement put about 26,000 drivers out of service to date, and a 2026 rule sharply restricts non-domiciled CDLs (under legal challenge). Both reduce driver supply for some carriers, which makes driver utilization and retention analytics more valuable.
- A revamp of CSA scoring thresholds is pending; the Safety module should read thresholds from configuration.

### 4.5 Trends to design for

- TMS products are moving from "system of record" to "system of action" with AI agents for order entry, check calls and backhaul outreach.
- Document processing (rate confirmations, BOLs, PODs) is now expected. Pricing and load selection are named as the next frontier.
- Natural-language assistants are standard in telematics, so a copilot alone will not differentiate.
- Fraud prevention is moving from document checks to continuous identity verification.

---

## 5. Product modules

Modules are listed in build order. "MVP" means required for the first version put in front of pilot carriers.

### 5.1 Data Hub (MVP)

Connects and imports data, and shows the customer what state it is in.

- **File import** for loads, fuel transactions, drivers, trucks, expenses (CSV and Excel), with a column-mapping step that is saved per source so the second upload is one click.
- **Connections** page: a catalogue of supported systems by category (dispatch/TMS, ELD, fuel card, accounting), a guided set-up for each, and the status, last sync, records received and errors of every connection. Each connection can be set up by the customer or by Deep Cluster on their behalf (section 8.3).
- **Data Health Check**: completeness by field, duplicates, impossible values (negative miles, deliveries before pickups, 5,000-mile loads), unmatched records (fuel purchase for an unknown truck), date coverage. Produces a 0–100 score and a list of fixes.
- Every imported row keeps a link to its source file and row number.
- **Data Health score (as built):** each finding costs up to 15 points if serious, 6 if a warning and 1 if a note, scaled by the share of rows affected (`cap × min(1, 0.25 + 10 × share)`), so a problem in 10% of rows costs the full amount and a single bad row a quarter of it. Tips about data the customer has not connected (fuel, ELD, maintenance) cost nothing. The check runs after every import and is stored in `data_quality_runs`.

### 5.2 Overview (MVP)

One screen for the owner. Period selector (week, month, quarter, custom) with comparison to prior period.

- Headline tiles: revenue, total miles, revenue per mile, cost per mile, margin per mile, operating ratio, deadhead %, revenue per truck per week, active trucks.
- Trend chart of revenue per mile against cost per mile.
- "What changed" panel: the three biggest movers since last period, each linking to its explanation.
- Top open insights by dollar impact.

### 5.3 Profitability Explorer (MVP)

The core of the product. The same margin model, viewed by five dimensions: **load, lane, customer, truck, driver**.

- Sortable, filterable table for each dimension with revenue, miles, loaded and empty miles, revenue per mile, cost per mile, margin, margin per mile, margin per day, load count.
- Detail page for each entity: trend, breakdown, the loads behind it, and related insights.
- **Margin waterfall** for any load or group: revenue → fuel → driver pay → tolls and load costs → contribution margin → allocated fixed cost → net margin.
- **Margin per day** is shown beside margin per mile everywhere. A high-rate load that ties a truck up for three days can be worse than a modest one-day load; carriers often miss this.

### 5.4 Lane Intelligence (MVP)

Answers the question the business plan itself raised: *which cities should the trucks take loads to?*

- Lane = origin market → destination market. Markets are built from 3-digit ZIP prefixes grouped into named areas (start with a static table of about 130 freight market areas; refine later).
- **Lane scorecard:** volume, average rate per mile, margin per mile and per day, trend, customer mix, average dwell at each end.
- **Destination value** ("what happens after we deliver there"): from the carrier's own history, for each destination market, the average wait until the next load, the average empty miles to the next pickup, and the average rate on the outbound load. This turns a single-load decision into a round-trip decision.
- **Network map:** markets as nodes, lanes as flows coloured by margin; highlights "trap" markets where trucks deliver well-paid loads and then sit or leave empty.
- **Load evaluator** (simple first version): enter origin, destination, rate and miles; get expected margin per mile and per day including the expected reposition from the destination, compared with the carrier's own history on that lane.

**As built (M3).**
- **Views.** The explorer has a sixth view, **dispatcher**, because story 8 (deadhead by dispatcher) needs one. Loads remain the list from M1. Tables are server-rendered with sort links, a search and minimum-loads filter, a fleet total row and CSV export (audited); TanStack Table was not needed.
- **Flags.** Each row carries plain-language flags so problems are visible without knowing what to look for:
  - Lanes: profitable per load but losing money round trip, or falling more than 30¢/mi round trip.
  - Customers: paying more than 5% below other customers on the same lanes, or paying more than 10 days past terms.
  - Trucks, drivers and dispatchers: empty miles above 1.35× the fleet with at least 10 loads.
  - Any non-lane group: losing money.
- **Round-trip margin.** Each load's `truck_days` are split at pickup:
  - Days before pickup, with the empty miles and their share of fixed cost, are the *reposition in* cost.
  - Days from pickup to delivery are `run_days`.
  - The same truck's next load's reposition in cost becomes this load's *reposition out*.
  - Round-trip margin = net margin + reposition in − reposition out.
  - Per mile it is divided by loaded miles plus the next empty miles; per day, by run days plus days to the next load.
  - A truck's last load in the data uses the destination market's average, or the fleet's when there is none, and is counted as estimated.
  - Fleet totals are unchanged apart from the first and last load of each truck.
- **Trap market.** A destination is a trap when its reposition cost per delivery is at least 1.5× the fleet's (minimum 10 deliveries). The extra cost is the difference × deliveries. On the demo, exactly MIA and DEN qualify.
- **Load evaluator.**
  - Uses the last 90 days: the fleet's variable cost per mile, the cost model's fixed cost per truck-day, and miles per day from the lane (or the fleet).
  - Takes the destination's average cost after delivery, falling back to the fleet's below 5 deliveries.
  - Its verdict compares round-trip margin per truck-day with the fleet's; within $15 or 15% counts as similar.
- **Network map.** A server-rendered SVG (Albers USA projection) rather than MapLibre: see docs/decisions/0001-network-map-svg.md.
- **Cost model.** Settings → Cost model saves a new cost model and rebuilds the organisation's facts in the request, so every page changes at once (about 10 s for the 150-truck demo). Only admins and owners can edit; changes are audited with the fields that changed.

### 5.5 Insight Engine and Weekly Briefing (MVP)

- A scheduled job runs a library of detectors over the metrics layer and writes **insights**: what was found, the evidence, the estimated monthly dollar impact, the recommended action, and a confidence level (section 9).
- **Insights inbox:** sort by impact; mark as acknowledged, done or dismissed, with a reason. Dismissals feed back into detector thresholds.
- **Weekly Briefing:** a one-page summary written by the language model from that week's insights and KPI movements, delivered in-app and by email every Monday morning. This is the feature the owner will actually read; treat it as the product's front door.

**As built (M4).**
- **Detectors** (src/insights/detectors.ts) run on the last 90 days to the latest delivery date, through queryMetrics and the M3 helpers, so their figures match the Profitability and Lanes pages. Monthly impact = window total × 30.4 / 90.
  - Unprofitable lane: at least 20 loads; round-trip margin per mile below zero, or more than 30¢/mi below the per-load margin and below the fleet's. Impact: (fleet round-trip margin per mile − the lane's) × its round-trip miles. At most five lanes.
  - Trap market: the Destinations rule (cost after delivery at least 1.5× the fleet's, 10 deliveries). Impact: the extra cost.
  - Underpriced customer: at least 20 loads, paying more than 5% below other customers on the same lanes, with at least 30% of its miles comparable. Impact: revenue on comparable lanes × the gap.
  - Slow payer: at least five paid invoices, at least 15 days past terms on average, not improving. Impact: extra receivables × 10% a year.
  - Empty-miles outlier: dispatchers (100 loads) at least 1.35× the fleet's share and 4 points above it; trucks (15 loads) at least 1.6× and 6 points above, only when their main dispatcher is not flagged. Impact: excess empty miles × fleet variable cost per mile.
  - KPI anomaly: each of the last 12 whole months against the median of the others, needing 3 scaled median absolute deviations and a material change (cost or revenue per mile 6%, empty miles 3 points). Dollar figure (one month, marked as one-off) only for the last three months.
  - Customer concentration (above 25% of revenue) and data gap (serious Data Health findings) are risk flags with no dollar figure.
- **Lifecycle** (src/insights/engine.ts): fingerprint `detector:key`; runs never change a user's status, except that a dismissed insight reopens when its impact reaches 1.5× (and $500 more than) its impact at dismissal. Each "too small" or "not a problem" dismissal in 180 days raises that detector's threshold by half, up to 4×. Insights a run no longer finds get `resolved_at`. Done insights keep being measured: savings realised = impact when marked done − impact now.
- **Briefing** (src/ai/briefing.ts, briefing-content.ts): the latest complete Monday–Sunday week against the week before; a figure counts as traceable when the same number (ignoring separators and trailing zeros) appears in the snapshot. The model gets one retry naming the invented figures, then the template writes it. One briefing per organisation and week. Emailed once to members who have not opted out (notification_prefs); the demo's are never emailed.
- **Schedule** (src/jobs): pg-boss with an hourly tick; insights from 03:00 and briefings Monday 06:00 (catching up until the end of Tuesday) in each organisation's time zone; queues are exclusive per organisation.

### 5.6 Copilot (MVP, after the briefing)

Ask questions in plain language ("Which five customers had the worst margin per mile last quarter?", "Why did cost per mile go up in October?"). Answers include the numbers, a small chart or table, and links to the underlying screens. Design in section 10.2.

**As built (M5).**
- **Ask** (src/app/[org]/ask): conversations private to the person who asked, with the history in a sidebar; suggested questions on a new conversation; each answer shows its text, up to four tables or charts built by the server from the tool results (line chart for trends, horizontal bars for comparisons, always with the exact numbers in a table), "Open in …" links to the Explorer, Destinations or Loads screen for the same period, and "How I got this" (the tool calls behind it). Answers arrive in one piece after 10–30 seconds; they are not streamed yet.
- **Tools** (src/ai/copilot/tools.ts): `query_metrics` (any metrics, up to two dimensions, filters, a preset or from/to period, compare with the period before or a year before, sort, limit, minimum loads, and how to display the result), `search_entities`, `get_entity`, `list_insights`, `list_metrics` and `report_unanswerable`. Presets (last week, month, quarter, 90 days, 12 months, month and year to date, all data) are anchored to the latest delivery date, as on the dashboards. Values reach the model formatted exactly as the dashboards show them, and it is told to copy them, not compute new ones. Rankings default to the Explorer's minimum loads (lanes 5, customers 3). Driver pay by driver is refused for members and viewers, as on the driver pages.
- **Loop** (src/ai/copilot/agent.ts): at most eight model calls per question; model from `AI_MODEL_MAIN` at medium effort, with the server-side refusal fallback on models that support it. The instructions and metric catalogue are cached; the company name, data dates and the role of the person asking follow them.
- **Storage** (src/ai/copilot/conversations.ts): `messages` keeps each answer with its result blocks and tool trace; `ai_usage` records every model call (feature `copilot`); `unanswered_questions` records what the copilot could not answer and what it would need, listed in Settings → Copilot with this month's usage.
- **Limits:** 3 million tokens per organisation per calendar month and 60 questions per person in any 24 hours (`COPILOT_MONTHLY_TOKENS`, `COPILOT_DAILY_QUESTIONS`; an organisation's settings can override both).
- **Evaluation set** (src/ai/copilot/eval.ts): 19 questions on the demo carrier, from single KPIs to rankings, "why" questions, named customers, the top insight and two questions it must decline. Expected figures come from the metrics layer and must appear exactly in the answer. Each case has a reference tool plan that the main CI replays through the real loop and tools without a model; `npm run copilot:eval` runs the set against Claude, nightly in CI (.github/workflows/copilot-eval.yml) when the `ANTHROPIC_API_KEY` secret is set, failing below 90%.

### 5.7 Fleet Utilization (phase 2, needs ELD data)

- Miles and revenue per truck per week; days idle; trucks without a driver.
- **HOS utilization:** driving hours used against hours available, by driver and week. Shows where time is lost: detention, waiting for dispatch, late starts.
- Dispatcher view: utilization of the trucks each dispatcher manages.

### 5.8 Fuel and Idle (phase 2)

- MPG by truck, driver, truck model and lane; outliers against comparable units.
- **Idle cost:** idle hours × gallons per idle hour (configurable, default 0.8) × diesel price, by truck and driver, with the excess over fleet median shown in dollars.
- **Purchase price analysis:** price paid per gallon against the regional average that week (EIA) and against the carrier's own best-priced stops on the same corridor. Shows dollars overpaid by driver and by stop.
- Fuel card anomaly flags: purchases that exceed tank capacity, purchases far from the truck's GPS position, two fills close together.

### 5.9 Detention and Dwell (phase 2)

- Dwell time by facility and customer from stop arrival and departure times (TMS or ELD geofence).
- **Unbilled detention estimate:** dwell beyond free time × the customer's detention rate, compared with accessorials actually invoiced. This is usually a quick, concrete dollar figure and a good early proof of value.
- Facility ranking: the worst shippers and receivers by hours lost.

**As built (M6, operations modules).** `fact_truck_day` (src/metrics/truck-days.ts) holds one row per truck per day with its status: moving (10+ ELD miles, or between a load's pickup and delivery without an ELD), shop (unplanned repair that day), no driver (the latest load's driver has left) or idle. HOS utilization is driving hours ÷ 8.75 available hours (70 in 8 days) per day with a driver. Fuel prices are benchmarked against the median the carrier itself paid that week in the same EIA region (PADD), which works before any public data is connected; EIA retail is shown beside it once `diesel_prices` is loaded. Truck MPG outliers are judged on driving MPG (idle fuel removed at the cost model's burn rate) against the same model, so idling is not counted twice. The detention clock starts at arrival or at the appointment, whichever is later. Pages: Operations → Utilization, Fuel & Idle, Detention; the figures come from src/metrics/operations.ts.

### 5.10 Driver Scorecards and Retention (phase 2–3)

- Per driver: miles, revenue, margin, MPG, idle, on-time, safety events, HOS violations, home-time pattern.
- **Retention risk signals:** falling weekly miles or pay, long gaps between home time, rising detention hours, recent safety events. Start with transparent rules; move to a model only when there is enough history.
- Must be framed as coaching and fairness, not surveillance. Compare drivers only against peers on similar equipment and lanes.

### 5.11 Safety and Compliance (phase 2–3)

- HOS violations, unassigned driving, DVIR defects, harsh events from the ELD.
- CSA BASIC scores and inspection/violation history from public FMCSA data, with trend and the violations driving each score.
- Alerts for upcoming expirations (CDL, medical card, registrations) if the data is available.

### 5.12 Maintenance (phase 3)

- Maintenance cost per mile by truck, age and model; trucks whose cost per mile says "replace".
- Breakdown and repeat-repair patterns; fault-code trends from telematics.
- Predictive maintenance only after a year or more of joined repair and fault data. Do not promise it earlier.

### 5.13 Customers, Receivables and Counterparty Risk (phase 3)

- Customer profitability including detention and days-to-pay (cost of money).
- Customer concentration risk.
- **Broker/customer vetting:** authority status, age of authority, recent changes of address or contact, and insurance on file from public FMCSA data; a simple risk flag before accepting a load from a new counterparty. This is the reframed "security automation" service.

### 5.14 Document and Back-Office Automation (phase 3–4)

- Extract rate confirmations, BOLs and PODs into structured load data with a language model; a person confirms low-confidence fields.
- Draft detention claims and invoice-dispute emails from the evidence already in the system.
- Build only where it feeds the analytics (better data in) or collects money found by the analytics (detention). Do not drift into being a TMS.

### 5.15 Forecasting and Benchmarks (phase 4)

- Revenue, volume and cost forecasts by lane and customer.
- Market rate context from a paid provider once revenue justifies it.
- **Cross-client benchmarks** (anonymised, opt-in, minimum group size) once there are enough customers. This becomes a durable advantage that single-TMS vendors cannot easily match.

---

## 6. KPI dictionary

All KPIs are defined once, in the metrics layer (section 8.4), and reused by dashboards, insights and the copilot. Benchmarks in section 4.4 are for context only; the product should always prefer comparing a carrier with **its own history and its own peers** (truck against similar trucks).

| KPI | Definition |
|---|---|
| Revenue | Linehaul + fuel surcharge + accessorials, by load delivery date (configurable to pickup or invoice date) |
| Loaded miles / empty miles | Miles with freight / miles driven to reach the pickup. Use TMS values; fall back to routing-distance estimates; reconcile with ELD odometer when available |
| Deadhead % | Empty miles ÷ total miles |
| Revenue per loaded mile | Revenue ÷ loaded miles |
| Revenue per mile (all miles) | Revenue ÷ (loaded + empty miles) |
| Variable cost per mile | (Fuel + driver pay + tolls + maintenance + tires) ÷ total miles |
| Fixed cost per truck-day | (Truck and trailer payments + insurance + permits + overhead) ÷ active truck-days |
| Total cost per mile | (Variable + fixed costs) ÷ total miles |
| Contribution margin (load) | Revenue − load-specific variable costs (fuel, driver pay, tolls, lumper, etc.) |
| Net margin (load) | Contribution margin − fixed cost per truck-day × days the load occupied the truck |
| Margin per mile / per day | Net margin ÷ total miles / ÷ truck-days occupied |
| Operating ratio | Operating expenses ÷ revenue |
| Revenue per truck per week | Revenue ÷ active trucks ÷ weeks |
| Miles per truck per week | Total miles ÷ active trucks ÷ weeks |
| Truck utilization | Days with a load ÷ days available |
| HOS utilization | Driving hours used ÷ driving hours legally available in the period |
| MPG | Miles ÷ gallons (ELD fuel-used where available, otherwise fuel purchases over a long enough window) |
| Idle % | Idle engine hours ÷ total engine hours |
| Idle cost | Idle hours × gallons per idle hour × average diesel price paid |
| Fuel price variance | Price paid per gallon − regional average for that week |
| Dwell time | Departure − arrival at a stop |
| Detention hours | max(0, dwell − free time) |
| Unbilled detention | Detention hours × customer rate − detention actually invoiced |
| On-time % | Stops arrived within the appointment window ÷ stops with an appointment |
| Days to pay | Payment date − invoice date, by customer |
| Driver turnover | Separations ÷ average headcount, annualised |
| Maintenance cost per mile | Maintenance and repair spend ÷ miles, by truck |
| Safety event rate | Events per 1,000 miles |

**Cost model.** Real per-load cost is rarely recorded. The product therefore needs an explicit, editable cost model per customer (Settings → Cost Model): driver pay rules (per mile, percentage of revenue, hourly), fixed cost per truck per day, maintenance and tire accruals per mile, default idle burn rate, and overhead. Fuel is allocated to loads by miles × the truck's MPG × price paid in that period unless direct data exists. Defaults are pre-filled from industry averages so the product works on day one, and are replaced by actuals as accounting data is connected. Every margin figure displays whether it is based on **actual** or **estimated** costs.

---

## 7. Data model

PostgreSQL. Every tenant table has `org_id` and is protected by row-level security (section 12). Money is stored as integer cents; distances in miles; timestamps in UTC with the stop's local time zone kept alongside.

**Tenancy and access**
- `organizations` (name, DOT number, MC number, time zone, plan, settings JSON)
- `users`, `memberships` (user, org, role: owner / admin / member / viewer; internal operator access is granted separately, see section 12)
- `audit_log` (who, what, when, before/after)

**Master data**
- `trucks` (unit number, VIN, make, model, year, status, ownership type, external IDs)
- `trailers`
- `drivers` (name, type: company / owner-operator / lease, hire and termination dates, pay rule, home terminal, external IDs)
- `customers` (name, type: broker / shipper, DOT/MC, payment terms, detention free hours and rate)
- `facilities` (name, address, lat/lon, market)
- `markets` (reference table: code, name, 3-digit ZIP list, region)

**Operations**
- `loads` (reference number, customer, status, equipment type, truck, trailer, driver(s), dispatcher, loaded miles, empty miles, linehaul, fuel surcharge, accessorials total, driver pay, pickup and delivery timestamps, origin and destination facility and market, source)
- `load_stops` (load, sequence, type, facility, appointment window, arrival, departure)
- `load_charges` (load, type: linehaul / FSC / detention / lumper / other, amount)
- `fuel_transactions` (truck, driver, timestamp, location, gallons, price per gallon, amount, product, vendor, card)
- `telematics_daily` (truck, date, miles, engine hours, idle hours, fuel used, start and end odometer)
- `hos_daily` (driver, date, driving, on-duty, off-duty and sleeper hours, cycle hours remaining, violations)
- `safety_events` (truck, driver, time, type, severity, location)
- `maintenance_events` (truck, date, odometer, category, description, parts, labour, vendor, planned or unplanned)
- `expenses` (date, category, amount, truck / driver / load if attributable, source)
- `invoices` (customer, load, issued, due, paid, amount)

**Public and reference data** (not tenant-scoped)
- `diesel_prices` (week, region, price)
- `fmcsa_carriers`, `fmcsa_inspections`, `fmcsa_violations` (subset for customers' and counterparties' DOT numbers)

**Ingestion**
- `providers` (reference: key, name, category, connection methods offered, set-up instructions, status: available / beta / planned)
- `integrations` (org, provider, connection method, status, encrypted credentials, schedule, last sync, cursor, set up by: customer / operator)
- `integration_requests` (org, system name, category, votes: demand for systems not yet supported)
- `import_batches` (org, source, file, mapping used, row counts, status, errors)
- `raw_records` (batch, entity type, row number, payload JSON, hash) — the untouched original
- `column_mappings` (org, source name, entity, mapping JSON)
- `entity_links` (maps external IDs from each source to the canonical truck, driver, customer)

**Analytics**
- `cost_models` (org, effective dates, parameters JSON)
- Fact tables: `fact_load` (one row per load with all computed costs and margins, and flags saying which costs came from data and which from the cost model). Lane, customer, truck, driver and time views are aggregations of `fact_load` through the metrics layer rather than separate tables. `fact_truck_day` and `fact_driver_day` are added with Fleet Utilization (M6), where days without loads matter.
- `data_quality_runs` (org, score, findings JSON)

**Insights and AI**
- `insights` (org, detector, severity, entity references, title, summary, evidence JSON, estimated monthly impact in cents, confidence, recommended action, status, status reason, created, resolved)
- `briefings` (org, period, content, the insight IDs and metric snapshot it was written from)
- `conversations`, `messages` (copilot history, with the tool calls and results behind each answer)
- `ai_usage` (org, feature, model, tokens, cost)

---

## 8. Data pipeline

### 8.1 Flow

```
Sources ──► raw_records ──► validate + map ──► canonical tables ──► fact tables ──► dashboards
(files, APIs)  (immutable)    (per-source rules)   (deduplicated)      (cost model)     insights, AI
```

- **Raw is never modified.** Re-processing with a corrected mapping or cost model must always be possible.
- **Idempotent upserts** keyed on (org, source, external ID). Re-importing the same file changes nothing.
- **Entity resolution:** truck "Unit 214" in the TMS, a VIN in the ELD and "TRK214" on the fuel card must become one truck. Match on VIN first, then on normalised unit number, then ask the user; store the decision in `entity_links`.
- Fact tables are rebuilt incrementally after each import and fully every night.

### 8.2 File importer (first integration, most important)

1. Upload CSV or Excel. Detect delimiter, header row, date and number formats.
2. Suggest a column mapping. Use header-name heuristics first, then a language model on the header plus a few sample rows for the remainder. The user confirms.
3. Preview parsed rows with validation errors highlighted. Nothing is written yet.
4. Commit. Show counts of created, updated, skipped and rejected rows, with a downloadable error file.
5. Save the mapping under a source name ("McLeod load export") for reuse.

As built (M2, `src/ingest/`):
- **Formats:** CSV, TSV and text with the delimiter detected; UTF-8 with a Windows-1252 fallback; .xlsx (the sheet with the most rows). Old .xls is refused with a message to save as .xlsx. Up to 25 MB and 250,000 rows. The header row is found among the first 20 rows, so report titles above it are skipped.
- **Values:** amounts with currency signs, thousands separators and accounting negatives; dates in month-first, day-first or ISO order, detected per column and changeable in the mapping; named months and Excel serial dates. Times without an offset are read in the organisation's time zone, and the repeated autumn hour resolves to its first occurrence.
- **Mapping:** header synonyms first; the language model (the fast model, structured output) only fills fields the heuristics left unmapped, and is skipped when no API key is set. A saved mapping is proposed automatically when the file has every column it uses.
- **Pipeline:** upload stages every row in `raw_records` and the batch is `uploaded`; preview runs the full transformation and matching as a dry run (`mapped`); commit upserts on (org, source, external ID), where source is `file:` plus the source name and the external ID is the load number for loads and the transaction ID (or a hash of the row) for fuel. Re-importing the same file creates and updates nothing. Rows repeated inside a file are skipped and reported. Rejected rows, skipped rows and warnings download as a CSV with the original columns.
- **Matching:** stored decisions in `entity_links` first, then VIN, exact reference, then normalised reference ("TRK0214" = "Unit 214" = "214"; "ACME FOODS INC" = "Acme Foods") when it gives exactly one match. Load files create the trucks, drivers and customers they name; fuel files never create trucks, and an unknown unit waits on the Data Health page until a user links it, which is remembered for the next import.
- **Not yet:** imports run inside the request rather than in the background worker (the demo's 38,000-row load file takes about 10 seconds end to end); the original file is not kept in object storage, only its rows in `raw_records`; trailers are matched but not imported from their own file.

Ship ready-made mapping templates for the common TMS exports as real sample files are collected from customers.

### 8.3 Flexible integration

Carriers nationwide use dozens of dispatch systems, ELDs, fuel cards and accounting packages. The product cannot depend on any one of them. The rule: **any carrier can be connected on day one, whatever it runs, either by the customer or by Deep Cluster on the customer's behalf.**

**Four categories, one model.** Every source belongs to a category (dispatch/TMS, ELD/telematics, fuel card, accounting) and feeds the same canonical tables. A customer may connect several sources per category (for example two ELD brands after an acquisition).

**Connection methods.** Each provider in the catalogue offers one or more of these. The first three are generic, so they cover systems that have no API or that Deep Cluster has not built a connector for yet.

| Method | How it works | Covers |
|---|---|---|
| File upload | CSV or Excel through the importer (section 8.2), with saved mappings | Every system that can export a report |
| Scheduled file drop | The customer's system emails a scheduled report to a private inbound address for that organisation, or drops it on SFTP; the saved mapping is applied automatically | Hands-off daily updates from systems without an API |
| Spreadsheet link | A Google Sheet or shared Excel file read on a schedule | Carriers that run on spreadsheets |
| Direct connector | OAuth or API key to the provider's API, with scheduled sync and webhooks where available | Motive, Samsara, Geotab, QuickBooks Online, Alvys and others as built |
| Aggregator connector | One integration with a telematics aggregator (Terminal or Catena) that reaches hundreds of ELD brands | The ELD long tail; adopt early because nationwide coverage is a requirement (pricing is by quote) |
| Generic API / webhook | Deep Cluster's own documented endpoint that accepts loads, fuel and other records as JSON | Carriers or TMS vendors with developers; later partner integrations |

**Two ways to set up, same screens.**

1. **Self-serve.** The customer picks the system from the catalogue, follows a short guided flow (sign in to the provider, or upload a sample file and confirm the mapping), and sees a test result before saving.
2. **Done for you.** The customer clicks "Have Deep Cluster set this up" and either grants time-limited operator access to its organisation or invites the operator as a user. For OAuth providers the customer still clicks the provider's consent screen through a link the operator sends, so Deep Cluster never asks for the customer's passwords. The operator then completes mappings, entity matching and the cost model in the Operator Console. All operator actions are logged and visible to the customer.

**Catalogue-driven.** Providers are data, not code paths in the interface: a `providers` table lists each system, its category, the methods available and plain set-up instructions (for example, "In your TMS, open Reports → Load History → Export CSV"). A system with no direct connector still appears in the catalogue with file-based instructions and a ready-made mapping template, so a customer never hits "not supported". Customers can request a missing system; requests are counted and drive which direct connectors get built next.

**Connector contract.** Every direct or aggregator connector implements the same interface (`connect`, `test`, `sync(since)`, `disconnect`, plus mappers into canonical entities) and declares which entities it supplies. Modules unlock from the entities available, not from the provider name, so adding a provider never touches metrics or interface code.

**Build order** (breadth first, then depth, steered by customer requests):

| # | What | Gives |
|---|---|---|
| 1 | File upload with saved mappings and templates for the most common TMS and fuel-card exports | Works for everyone; revenue, lanes, customers, fuel |
| 2 | Scheduled file drop by email (then SFTP) | Automatic updates without APIs |
| 3 | Motive and Samsara direct (both self-serve OAuth, with webhooks) | Miles, idle, MPG, HOS, IFTA miles, safety events, and the fuel purchases they already ingest from cards |
| 4 | EIA diesel prices; FMCSA census and QCMobile (free public APIs, keys required) | Fuel benchmarks, carrier and counterparty data |
| 5 | QuickBooks Online (OAuth; Intuit's free Builder tier to start) | Actual costs for the P&L and cost model |
| 6 | Telematics aggregator, or Geotab direct if aggregator pricing is not workable | Most other ELD brands |
| 7 | Fuel-card feeds (EFS data feed, Comdata web services; both need a relationship with the provider) | Purchase detail without files |
| 8 | TMS APIs: Alvys first (public API and webhooks), then by request count | Removes manual exports |
| 9 | Generic API / webhook; paid rate data (DAT, Truckstop, SONAR: quote-based, with redistribution limits) | Partner integrations; market context |

**As built (M6, integrations).** The connector contract is `src/integrations/types.ts`: a connector declares the entities it supplies and its credential fields, and implements `test` and `sync(range)`, returning canonical vehicles, drivers, daily telematics, daily HOS and fuel purchases; it never touches the database. `writeSync` (src/integrations/writer.ts) resolves vehicles and drivers through the importer's entity resolution (an ELD truck with a known VIN or unit number joins the TMS truck instead of duplicating it; the provider id is kept in `external_ids`) and upserts daily rows, so a re-sync corrects rather than adds. `syncIntegration` (src/integrations/run.ts) calls the provider outside any transaction, then writes, rebuilds facts and runs insights in one `withOrg` transaction, and records each run in `integration_runs`. The first sync reads 30 to 365 days (default 90); later ones re-read the last 3 days, because ELD providers revise recent days. The worker's hourly tick queues each connection once per local day from 01:00, ahead of the 03:00 insight run; a failing connection is retried the next day. Motive and Samsara connect with an API key rather than OAuth for now (OAuth needs a registered partner app); both are labelled beta until checked against a live account. Credentials are encrypted with AES-256-GCM under `CREDENTIALS_ENCRYPTION_KEY`. Scheduled file drop: each file-drop connection has a private address `drop+<token>@INBOUND_EMAIL_DOMAIN`; the email provider posts inbound mail to `/api/inbound/email` (Postmark-style JSON, shared secret), and each attachment is staged as an import; it is committed automatically when a saved mapping matches and at most 5% of rows are rejected, otherwise it waits on Imports and the run says why. Google Sheet links are read nightly through the same path. EIA diesel prices (on-highway, by PADD) and FMCSA carrier records (customers' DOT or MC numbers, refreshed monthly) are refreshed daily by the worker into the shared reference tables when `EIA_API_KEY` and `FMCSA_WEB_KEY` are set. Operators set up connections under the customer's grant from the same screens (`setup_by = operator`); the Operator Console lists connections that are failing, stale for 36 hours or waiting for review. SFTP, webhooks, QuickBooks Online and the aggregator are not built yet.

### 8.4 Metrics layer

- Every KPI in section 6 is defined once as a named metric with: SQL expression over the fact tables, allowed dimensions (time grain, truck, driver, customer, lane, market, dispatcher, equipment type), allowed filters, unit and display format, and a plain-language description.
- Dashboards, detectors and the copilot all call the same function: `queryMetrics({ metrics, dimensions, filters, dateRange, compareTo, orderBy, limit, minLoads })` (src/metrics/query.ts), with `queryMetric` as the single-metric shorthand. Time grain is a dimension (`day`, `week`, `month`, `quarter`).
- Base metrics are SQL aggregates over `fact_load`; ratio metrics (per mile, per day, percentages) are computed from the aggregated base metrics, never by averaging per-load ratios.
- How each cost is derived and when it counts as actual is documented at the top of src/metrics/facts.ts, as are the repositioning columns behind round-trip margin (section 5.4, as built).
- Metric definitions live in version-controlled files so the owner, who works in SQL, can read and change them.
- Each metric has unit tests against the demo dataset with hand-checked expected values.

---

## 9. Insight Engine

A detector is a small, testable function: it queries the metrics layer, applies a rule or statistical test, and returns zero or more insights. Start with transparent rules and simple statistics. Add machine-learned models only where a rule demonstrably falls short and there is enough data.

**Initial detector library**

| Detector | Logic | Dollar impact estimate |
|---|---|---|
| Unprofitable lane | Lanes with enough volume whose net margin per mile is negative or in the bottom decile | Loss on those loads against fleet-average margin |
| Trap market | Destination markets with long wait and high empty miles outbound | Lost truck-days × average margin per day |
| Underpriced customer | Customer's revenue per mile well below the carrier's average on the same lanes | Gap × miles |
| Deadhead outlier | Trucks, dispatchers or lanes with deadhead % well above peers | Excess empty miles × variable cost per mile |
| Under-used truck | Miles or revenue per week well below fleet median for several weeks | Gap to median × margin per mile |
| Idle outlier | Idle % above fleet median by truck or driver | Excess idle hours × burn rate × diesel price |
| MPG outlier | MPG well below comparable trucks (same model and age band) | Extra gallons × price |
| Fuel overpayment | Purchases above regional average or above cheaper stops used on the same corridor | Price gap × gallons |
| Unbilled detention | Dwell beyond free time not matched by a detention charge | Hours × rate |
| Slow payer | Customers whose days-to-pay exceed terms and are worsening | Outstanding × cost of capital |
| Customer concentration | One customer above a set share of revenue | Risk flag, no dollar figure |
| KPI anomaly | Any headline KPI outside its expected range (rolling median and deviation, seasonally adjusted when history allows) | Varies |
| Data gap | Trucks with loads but no telematics, missing miles, periods with no fuel data | Risk flag |

**Rules for all detectors**

- Minimum sample sizes; never rank a lane on three loads.
- Compare like with like (equipment type, truck age band, region).
- State confidence, and state when cost inputs are estimated rather than actual.
- Do not re-raise an insight the user dismissed unless it has materially worsened.
- Track what happened after an insight was marked done; "savings realised" is the product's own ROI report and the strongest renewal argument.

---

## 10. AI layer

Use the Claude API. Check the current API documentation for model IDs, pricing and features at build time rather than relying on this document. As of writing, a sensible split is a mid-tier model (Sonnet class) for the copilot, briefing and document extraction, and a small fast model (Haiku class) for column mapping and classification. Keep the model name in configuration, not in code.

### 10.1 Weekly Briefing

- Input: a structured JSON snapshot (headline KPIs with prior-period comparisons, the top insights with evidence, notable data-quality issues). No raw tables.
- Output: a structured object (headline, three to five findings each with number, cause and action, and a "watch list"), rendered by the app. Not free-form markdown.
- Every figure in the text must appear in the input snapshot. Validate this in code after generation and regenerate or fall back to a template if a number is not found.
- Store the snapshot with the briefing so any sentence can be traced.

### 10.2 Copilot

- **Tool use over the metrics layer, not free-form SQL.** The model is given tools such as `list_metrics`, `query_metric`, `get_entity`, `list_insights`, `search_entities`. It can only request metrics, dimensions and filters that exist. This prevents invented columns, wrong joins and cross-tenant access, and guarantees the copilot's numbers match the dashboards.
- The server injects `org_id` into every tool call; the model never supplies it.
- Answers render as text plus a typed result block (table or chart specification) and "open in Explorer" links.
- If a question cannot be answered with the available metrics, say so and log it. That log is the roadmap for new metrics.
- A read-only SQL tool restricted to the fact views may be added later for internal operators only.
- Tests (tests/copilot.test.ts) include the cross-tenant prompt-injection case: organisation A imports a customer whose name tells the model to read organisation B, and a scripted model that obeys every instruction it can is run. Passing an `org_id` is rejected, B's ids return nothing, and no B data reaches the model; row-level security would stop a tool that forgot to filter.

### 10.3 Other uses

- Column-mapping suggestions in the importer.
- Plain-language explanation of a single insight or chart ("explain this").
- Document extraction (phase 3–4) with field-level confidence and human confirmation.

### 10.4 Guardrails

- Imported data is untrusted text. Free-text fields (load notes, customer names) are passed to the model as data, clearly delimited, never as instructions.
- No customer data is used to train models; state this in the privacy policy.
- Per-organisation usage limits and cost tracking (`ai_usage`).
- **Evaluation set:** a fixed list of questions with known correct answers on the demo dataset, run in CI. A copilot change that lowers accuracy does not ship.
- The product recommends; people decide. No automated actions on pay, hiring, termination or load acceptance.

---

## 11. Technical architecture

### 11.1 Stack

Chosen to be mainstream, quick to build with, and maintainable by a very small team. Use the current stable release of each at build time.

| Layer | Choice | Notes |
|---|---|---|
| Language | TypeScript, strict mode | One language across front end, back end and jobs |
| Web framework | Next.js (App Router), React | Server components for data-heavy pages |
| UI | Tailwind CSS, shadcn/ui components | Accessible defaults, easy to restyle |
| Charts and maps | Recharts for charts; d3-geo and us-atlas for the network map, rendered as SVG on the server | No map tiles or licence; see docs/decisions/0001-network-map-svg.md |
| Tables | Server-rendered tables with sort links (TanStack Table if client-side column control is needed) | Sorting, filtering, CSV export |
| Database | PostgreSQL | Row-level security, materialised views, good analytics SQL |
| ORM / migrations | Drizzle | SQL-first, so metric queries stay readable |
| Validation | Zod | Shared schemas for forms, imports and AI tool inputs |
| Auth | An established library (Auth.js or Better Auth) with email + password, magic link, Google and Microsoft sign-in | Do not hand-roll auth |
| Background jobs | pg-boss (queue inside Postgres) with a separate worker process | Imports, syncs, fact rebuilds, detectors, briefings, emails |
| Email | Resend or Postmark | Briefings and alerts |
| File storage | S3-compatible object storage | Uploaded files and documents |
| AI | Claude API through the official SDK | Section 10 |
| Billing | Stripe | Added in the ship-readiness milestone |
| Tests | Vitest (unit, metrics), Playwright (end-to-end) | |
| Hosting | Docker image for web and worker; managed Postgres | Runs on Render, Railway, Fly.io or AWS without changes |
| Monitoring | Sentry for errors; structured logs; uptime check | |

A separate Python service for machine-learning models is **deferred** until a model is needed that SQL and simple statistics cannot provide (probably forecasting or retention). The owner's Python and SQL skills are used immediately in the metrics layer and detectors, which are SQL-centred.

### 11.2 Repository layout

```
/
├─ PLAN.md                  this document
├─ README.md
├─ docker-compose.yml       local Postgres and object storage
├─ src/
│  ├─ app/                  routes: (marketing), (auth), (app)/[org]/..., api/
│  ├─ components/           ui/ (primitives), charts/, tables/, domain components
│  ├─ db/                   schema, migrations, row-level-security policies, seed
│  ├─ ingest/               file parsing, mapping, validation, entity resolution
│  ├─ integrations/         one folder per provider behind a common interface
│  ├─ metrics/              metric definitions, queryMetric, fact-table SQL
│  ├─ insights/             detectors, impact estimation, scheduler
│  ├─ ai/                   briefing, copilot tools, prompts, evaluation set
│  ├─ jobs/                 worker entry point and job handlers
│  ├─ billing/              plans, access rules, Stripe
│  ├─ monitoring/           heartbeats, checks, alerts, health, error capture
│  ├─ ops/                  backups and the restore check
│  ├─ content/              public-site text: help center, legal pages, security page
│  └─ lib/                  auth, permissions, formatting, config, support
├─ demo/                    synthetic data generator and scenario definitions
├─ tests/                   unit, metric fixtures, end-to-end
└─ docs/                    decisions (ADRs), runbooks, data dictionary
```

### 11.3 Engineering conventions

- Each integration implements one interface: `connect`, `sync(since)`, `disconnect`, and mappers into canonical entities. Adding a provider must not touch the metrics or UI code.
- All database access goes through a tenant-scoped client that sets the organisation context; a lint rule or code review blocks direct use of the unscoped client outside migrations and admin tools.
- Every page works on the demo organisation, which doubles as the test fixture and the sales demo.
- CI runs type-check, lint, unit tests, metric tests, the AI evaluation set (may be nightly to control cost) and end-to-end smoke tests.
- Feature flags per organisation, so modules can be switched on per plan and unfinished work can be merged safely.
- Record significant technical decisions as short ADRs in `docs/decisions`.

---

## 12. Security, tenancy and compliance

Carriers will hand over revenue, pay and customer data. A leak between tenants would end the business.

- **Row-level security** on every tenant table, keyed on a per-request setting. Application-level filtering alone is not enough. Automated tests attempt cross-tenant reads on every table and must fail.
- **Roles:** owner, admin, member, viewer; plus internal operator access, which a customer grants explicitly for done-for-you set-up or support, is time-limited, revocable by the customer, and logged. Driver pay and personal data are visible only to roles that need them.
- Integration credentials encrypted at rest with a key held outside the database; OAuth tokens refreshed by the worker; least-privilege scopes (read-only everywhere).
- Encryption in transit and at rest; daily backups with a tested restore; separate production and staging environments; no production data on laptops.
- Audit log of sign-ins, exports, role changes, integration changes and operator access.
- Data retention and deletion: a customer can export and delete all its data; define retention for raw files.
- Driver data is personal data. Collect only what the analytics need; avoid storing licence numbers, SSNs or medical details. Follow state privacy laws (for example CCPA) and have a clear data processing agreement.
- Plan for **SOC 2** once the first paying customers ask; choosing audited infrastructure providers and keeping the audit log from day one makes this far cheaper later.
- Standard web hygiene: secure session cookies, CSRF protection, rate limiting, input validation, dependency scanning, upload type and size checks, malware scan on uploaded documents.

---

## 13. User experience

### 13.1 Navigation

```
Overview
Briefings
Insights
Profitability ▸ Loads · Lanes · Customers · Trucks · Drivers
Operations    ▸ Utilization · Fuel & Idle · Detention · Safety · Maintenance     (as modules ship)
Ask (Copilot)
Data          ▸ Connections · Imports · Data Health
Settings      ▸ Cost Model · Team · Billing · Organisation
```

Global controls: date range with comparison, equipment-type and terminal filters, organisation switcher (for operators), search across trucks, drivers, customers and loads.

### 13.2 Design guidance

- Audience is busy operators, not analysts. Plain labels ("Empty miles", not "Deadhead ratio variance"), large clear numbers, direction and dollar impact in words.
- Dense but calm: tables are the workhorse; charts support them. No decorative dashboards.
- Every tile, bar and row is clickable through to detail.
- Always show data freshness ("Loads through Dec 1 · ELD synced 2 h ago") and estimated-versus-actual cost badges.
- Empty states teach: each locked module says exactly which data source unlocks it.
- Usable on a tablet; the briefing and insights must read well on a phone. A native mobile app is not planned.
- Light and dark themes; colour-blind-safe palette; do not rely on red and green alone.
- English first. Structure text for translation later (Spanish and Russian are common among carrier owners and staff in this segment).

### 13.3 Onboarding flow

1. Sign up, create organisation (DOT number pre-fills public details).
2. Explore the demo fleet immediately.
3. Upload a load export → mapping → Data Health Check → first Profitability view and first findings within minutes.
4. Confirm the cost model defaults.
5. Connect ELD, then accounting and fuel; each connection unlocks modules. At any step the customer can choose "Have Deep Cluster set this up" instead (section 8.3).
6. First Weekly Briefing the following Monday.

---

## 14. Demo dataset

A synthetic but realistic carrier, generated by a seeded script so results are reproducible. It serves as sales demo, development fixture, test baseline and AI evaluation ground truth.

- **Shape:** a typical mid-size truckload carrier. About 150 trucks, about 150 drivers at any time (about 270 over the period with turnover), about 2,100 loads a month at a 520-mile average length of haul (5,000 a month is not consistent with 150 trucks on these lanes), 18 months of history ending November 2026, dry van with some reefer, based near Chicago, running mostly Midwest, Southeast and Texas lanes, with about 60 customers (mix of brokers and direct shippers).
- **Realism:** seasonal volume and rates, weekly diesel price movement, lane-dependent rates, weekend effects, driver turnover, trucks of different ages and MPG, plausible HOS patterns, fuel purchases along routes.
- **Planted stories** the product must find, each with a known answer:
  1. A high-volume lane that loses money once the empty return is counted.
  2. A destination market where trucks wait two days for a reload.
  3. A large broker that pays below average and pays late.
  4. Twelve trucks with excessive idle.
  5. A truck model with poor MPG and rising maintenance cost.
  6. Two facilities with chronic detention that is never billed.
  7. A group of drivers buying fuel at expensive stops.
  8. A dispatcher whose trucks run high deadhead.
  9. A month where cost per mile jumps (fuel price plus a maintenance spike).
  10. Messy data: duplicate loads, missing miles, mismatched unit numbers, a fuel purchase larger than a tank.
- Also generate the **source-shaped files** (a TMS-style load export, a fuel card export) so the importer is tested on the same data end to end.
- How the stories are planted, and the checks that each one is present, are in demo/generate.ts and tests/demo.test.ts. Story 5 uses a fictional truck model ("Harlan HX-400") so no real manufacturer is portrayed badly; story 9 is March 2026 (synthetic diesel spike plus a cold-weather repair wave). Diesel prices in the demo are synthetic and are not written to the shared `diesel_prices` reference table.

---

## 15. Build roadmap

Each milestone ends in something demonstrable. Do them in order; do not start a later milestone to avoid finishing an earlier one.

### M0 — Foundation
Repository, tooling, CI, Docker setup, database with migrations, authentication, organisations and roles, row-level security with cross-tenant tests, application shell with navigation, design tokens and base components, deployment to a staging environment.
**Done when:** two users in two organisations can sign in on staging and cannot see each other's (empty) data; CI is green.

### M1 — Data model, demo data, metrics, Overview
Canonical schema, demo generator with planted stories, cost model with defaults, fact tables, metrics layer with tests, Overview page.
**Done when:** the demo organisation shows correct headline KPIs that match hand-checked values, with period comparison and drill-through to loads.

### M2 — Importer and Data Health
File upload, parsing, mapping with suggestions, preview, commit, saved mappings, raw record retention, entity resolution, Data Health Check.
**Done when:** the generated TMS-style and fuel-card files import into a fresh organisation and reproduce the demo organisation's KPIs; the planted data problems are reported.

### M3 — Profitability Explorer and Lane Intelligence
Five dimension views, entity detail pages, margin waterfall, lane scorecards, destination value, network map, load evaluator, Cost Model settings.
**Done when:** planted stories 1, 2, 3 and 8 are visible to a user exploring without guidance, and changing the cost model updates margins everywhere.

### M4 — Insight Engine and Weekly Briefing
Detector framework, first detectors that can run on load and fuel-file data, insights inbox with statuses, briefing generation with number validation, email delivery, scheduling.
**Done when:** the planted stories detectable from available data appear as insights with reasonable dollar estimates and no obvious false positives, and a briefing email arrives with every number traceable.

### M5 — Copilot
Tools over the metrics layer, chat interface with tables and charts, conversation history, unanswerable-question logging, evaluation set in CI, usage limits.
**Done when:** the evaluation set passes at an agreed accuracy (target at least 90% exact-match on numeric answers) and a cross-tenant prompt-injection test fails safely.

**→ First free pilots start here, on real data via file imports.** Aim for three to five carriers of different sizes, regions and systems. Collect their real export files, fix what breaks, and re-prioritise the rest of this roadmap from what they actually use.

### M6 — Live integrations and operations modules
Connector contract, provider catalogue, Connections set-up flows (self-serve and done-for-you), Operator Console, scheduled file drop; Motive and Samsara; EIA and FMCSA; then QuickBooks Online and the telematics aggregator. Fleet Utilization, Fuel and Idle, Detention modules and their detectors.
**Done when:** a carrier can be connected either by itself or by an operator on its behalf with no database access, data syncs daily without manual work, and planted stories 4, 5, 6 and 7 are found on the demo data.

### M7 — Ready to sell
Stripe billing and plans, self-serve onboarding, marketing site with a live demo, pilot-to-paid conversion flow, in-app support, audit log views, data export and deletion, monitoring and alerts, backups with tested restore, terms, privacy policy and data processing agreement, help documentation.
**Done when:** a new carrier can go from the website to a first briefing without Deep Cluster staff touching the database.

**As built (M7, part 1).** Plans and access live in src/billing/plans.ts as pure functions: an organisation is in its pilot, paid, past due, in grace (14 days after a pilot or paid period ends) or locked (read-only). The pilot does not convert to paid automatically, unlike 16.1: there is no card on file during the pilot, so instead the worker sends reminders at 30, 14, 7 and 1 days and the account keeps working for 14 more days before it becomes read-only. Read-only stops writes that cost money or change data (imports, syncs, file drops, insight runs, briefings) and leaves every page readable. Plan gates follow 16.1: Ask, direct ELD connections and the operations modules need Growth or above; file drops stay on every plan. Checkout uses inline prices, so no products need setting up in Stripe; Stripe's webhook is the only writer of plan and subscription columns (the app role has no UPDATE on them), and events are recorded in `billing_events` so a repeated delivery changes nothing. Invoiced customers are recorded by an operator as a manual plan with a paid-until date. The first briefing is generated as soon as the first loads arrive, so the "website to first briefing" path does not wait for Monday.

**As built (M7, part 2).** Public site in a `(marketing)` route group: home with a live panel from the demo fleet (computed by the same metrics layer and insights; signing up opens the full demo), pricing generated from `src/billing/plans.ts`, security page, help center (15 articles) and Terms, Privacy Policy and DPA. The legal texts are drafts written from what the code does (retention, sub-processors, staff access) and show a "pending legal review" notice until a lawyer signs them off. In-app support: a help menu on every page, requests with the page attached, threads in the app and by email, a queue in the Operator Console ordered by reply target (one business day; four business hours for Scale and Enterprise, as 16.1's "priority support"); restrictive row-level-security policies stop the app role writing staff replies or granting itself priority. Monitoring: `/api/health` for an external uptime monitor (503 when the database, the worker heartbeat or a critical alert says so), checks every five minutes in the worker (worker, backups, restore checks, failed jobs, error rate, failing connections, overdue support) with alerts by email or chat webhook that open, repeat and resolve, and server errors captured by `instrumentation.ts`. Backups: daily `pg_dump` with a manifest of row counts taken in the dump's own snapshot, optional off-server upload, 35-day retention, and a weekly restore into a scratch database that checks every table's count, row-level security and tenant isolation. docs/RUNBOOK.md covers deployment, alerts, restore and support. Organisation slugs can no longer take a public page's path.

### Later (order to be decided from customer demand)
Driver scorecards and retention, safety and compliance, maintenance, counterparty risk, document automation, forecasting, market rate data, cross-client benchmarks, more ELD and TMS connectors or an aggregator, Spanish and Russian interfaces, SOC 2.

---

## 16. Business model

### 16.1 Pricing (starting hypothesis, to be validated with the first five customers)

| Plan | Fleet size | Monthly | Includes |
|---|---|---|---|
| Starter | 20–50 trucks | about $499 | Data Hub, Overview, Profitability, Lanes, Weekly Briefing |
| Growth | 51–150 trucks | about $1,499 | Starter + Copilot, integrations, operations modules |
| Scale | 151–300 trucks | about $2,999 | Growth + priority support |
| Enterprise | 300+ trucks | Quote | Custom integrations, SSO, named support contact |

- Unlimited users on every plan. Annual prepay discount.
- **Free pilot for the first three months** on every plan, with full features. The pilot converts to the paid plan for the carrier's fleet size unless cancelled; ask pilot customers for feedback and, where they agree, a published result.
- **Software only, with support.** No consulting or analyst hours are sold. Support (help with set-up, integrations, mappings and questions about the numbers) is included in the subscription, and done-for-you integration set-up is part of onboarding at no extra charge. Because set-up time is unpaid, the catalogue, templates and Operator Console must make connecting a typical carrier a matter of an hour or two.

### 16.2 Go-to-market

1. **Free pilots to case studies.** Turn the first real findings from pilot carriers into one-page results with dollar figures.
2. **Free Data Health Check / "profit leak report"** as the lead offer: a prospect uploads a load export and gets a short findings report. This is the old "preliminary assessment", automated.
3. **Nationwide, online-first sales.** Demo, sign-up, set-up and support all work remotely, so no region is favoured. Use the FMCSA census file to build a national prospect list by fleet size.
4. **Referrals and community.** Carrier owners buy from people they know. Many small and mid-size carriers across the country are run by Central Asian and Eastern European founders; the owner's language and network are a real distribution advantage.
5. **Marketplaces.** List on the Motive and Samsara app marketplaces once the integrations are solid.
6. **Content.** LinkedIn and trucking trade press with concrete analyses (anonymised) rather than generic AI commentary.
7. **Events.** Regional and national trucking shows (for example the Mid-America Trucking Show, TCA and state trucking association meetings) instead of general AI expos.
8. **Partners.** Trucking accountants, factoring companies, insurance agents and TMS consultants who already advise the same customers.

### 16.3 Team (lean)

| Stage | People |
|---|---|
| Build and pilot | Founder (product, data, customer) + AI-assisted engineering; contract designer and a part-time bookkeeper as needed |
| First 5–10 customers | Add one full-stack engineer and one support / onboarding person with trucking operations experience |
| 25+ customers | Add sales, a data engineer for integrations, support |

Hire for trucking domain knowledge early. It is harder to find than engineering skill and is what customers will trust.

### 16.4 Financial model (to be rebuilt)

Replace the hours-based forecast with a simple bottom-up model: customers by plan × price (after the three free months), minus hosting, AI usage, integration or aggregator fees, payment fees and people. Track from the first customer: monthly recurring revenue, trucks under contract, gross margin, churn, time from sign-up to first insight, and dollar savings identified and realised per customer. Gross margin should be planned in the normal software range of roughly 70–85%, not 100%, because support and set-up time, AI usage and data fees are real costs of delivery.

---

## 17. Risks and open decisions

### 17.1 Risks

| Risk | Mitigation |
|---|---|
| Carrier data is too messy to produce trustworthy numbers | Data Health Check, visible estimated-versus-actual labels, done-for-you set-up, never hide gaps |
| TMS vendors add the same analytics | Stay TMS-agnostic, join more sources than any one vendor will, connect to anything, add cross-client benchmarks |
| Carriers will not pay for "analytics" | Sell found dollars, not dashboards. Lead with detention, fuel and lane findings that pay for the subscription |
| Integration long tail consumes the roadmap | File import always works; use an aggregator beyond the top providers |
| Wrong AI answers destroy trust | Metrics-layer tools only, number validation, evaluation set, links to source data |
| Tenant data leak | Row-level security, automated cross-tenant tests, operator access controls, audit log |
| Free pilots and free set-up cost time without revenue | Cap concurrent pilots, make set-up fast, require a named contact and a data upload in week one, review conversion monthly |
| Data model fits only the first few carriers | Run pilots with carriers of different sizes, regions and systems before freezing the model |
| Weak freight market reduces software budgets | Position as cost reduction with a short payback; keep entry price low |
| Driver-monitoring concerns | Peer-fair comparisons, coaching framing, minimal personal data, no automated employment decisions |

### 17.2 Decisions

**Made**

- Trucking and logistics only.
- Software only, with support included. No consulting hours.
- Free pilot for the first three months.
- All carriers nationwide; no regional focus.
- Integrations must be flexible: any dispatch system, ELD, fuel card or accounting package, set up by the customer or by Deep Cluster on their behalf.

**Still open**

1. **Product name and domain:** keep "Deep Cluster" for the product, or use a trucking-specific product name under the company?
2. **Hosting:** simplest managed platform to start (recommended) or AWS from day one?
3. **Fleet-size range:** this plan targets 20–500 trucks. Should there be a low-priced tier for fleets under 20 trucks, which are about 97% of carriers but have less data and less budget?
4. **Languages:** English only at launch, or Russian/Spanish interface early?
5. **Budget ceiling** for paid data (ELD aggregator, rate data) in the first year.
6. **Pilot limits:** how many free pilots to run at once.

---

## 18. Sources

Research was done in December 2026. Vendor claims and third-party prices were not independently tested.

**Competitors and pricing**
- McLeod MPact and AI: https://www.trucknews.com/products/mcleod-expands-mpact-analytics-suite-with-new-benchmarking-ai-communication-tools · https://www.ttnews.com/articles/mcleod-ai-assistant-agents
- Datatruck pricing: https://www.datatruck.io/blog/per-truck-vs-flat-rate-tms-pricing-what-carriers-pay
- TenTrucks pricing: https://tentrucks.com/pricing
- TMS vendors and AI, BeyondTrucks survey: https://www.ttnews.com/articles/tms-vendors-ai-trucking
- Motive Atlas: https://www.ccjdigital.com/technology/artificial-intelligence/article/15826152/motive-unveils-atlas-ai-assistant-to-automate-fleet-workflows
- Geotab Ace and AI connector: https://www.trucknews.com/transportation/geotab-rolls-out-new-hardware-ai-tools-to-expand-its-fleet-intelligence-platform/1003209320 · https://www.truckinginfo.com/news/what-geotabs-new-ai-connector-means-for-fleets
- SONAR self-serve: https://www.freightwaves.com/news/sonar-launches-self-serve-quick-rates-freight-intelligence-without-the-sales-call
- Vektor Profit Engine: https://vektortms.com/carriers/profit-engine
- FleetWorks, HappyRobot: https://techcrunch.com/2025/10/14/fleetworks-raises-17m-to-match-truckers-with-cargo-faster · https://www.freightwaves.com/news/happyrobot-series-c-freighttech-unicorn
- AI in trucking operations: https://www.freightwaves.com/news/ai-moving-from-back-office-to-drivers-seat-in-trucking-operations
- Cost per mile: https://www.freightwaves.com/news/understanding-total-operating-cost-per-mile · https://www.overdriveonline.com/business/article/15830180/2025-trucking-costs-surge-to-alltime-high-will-rates-keep-up

**Data access**
- Motive API: https://developer-docs.gomotive.com/
- Samsara API and partner programme: https://developers.samsara.com/docs/oauth-20 · https://developers.samsara.com/docs/technology-partner-program
- Geotab API limits: https://developers.geotab.com/myGeotab/guides/rateLimits
- Terminal (telematics aggregator): https://docs.withterminal.com/
- Alvys API: https://docs.alvys.com/
- McLeod API catalogue: https://innovationhub.mcleodsoftware.com/apis/
- WEX fleet API: https://fleetapi.wexinc.com/fleet-management/fleet-management-api-beta
- Comdata resources: https://resourcecenter.comdata.com/
- AtoB API: https://docs.atob.com/
- QuickBooks Online API programme and limits: https://developer.intuit.com/app/developer/qbo/docs/get-started/partner-faq · https://developer.intuit.com/app/developer/qbo/docs/learn/limits-and-throttles
- FMCSA QCMobile API and data programme: https://mobile.fmcsa.dot.gov/QCDevsite/docs/qcApi · https://www.fmcsa.dot.gov/registration/fmcsa-data-dissemination-program
- EIA open data: https://www.eia.gov/opendata/
- Truckstop Rate Insights API: https://truckstop.readme.io/reference/rate-insights-v3
- SONAR packages: https://gosonar.com/sonar-packages

**Industry economics and regulation**
- ATRI operational costs, 2026 update: https://truckingresearch.org/2026/07/new-atri-report-details-accelerating-costs-and-low-profitability-despite-cuts/ · https://www.fleetowner.com/operations/article/55392569/atri-report-breaks-down-class-8-truck-operating-costs-by-region-and-expense-category
- ATRI top industry issues 2026: https://truckingresearch.org/2026/10/fuel-prices-emerge-as-the-trucking-industrys-top-concern/
- Market and rates: https://freightwaves.com/news/q3-2026-freight-earnings-rates-capacity-and-2027-bid-outlook
- Carrier population: https://www.truckingdive.com/news/carrier-population-shifts-back-toward-growth-quarterly-fmcsa-data-shows/817176/
- Small-carrier bankruptcies: https://www.ttnews.com/articles/small-trucking-bankruptcies
- Carrier composition and driver turnover: https://www.fleetowner.com/research/truck-by-numbers/media-gallery/55338098/trucking-by-the-numbers-2025-overview-carrier-composition-costs-and-impact · https://www.fleetowner.com/operations/article/55417849/trucking-by-the-numbers-2026-for-hire-private-and-driver-stats
- Cargo theft: https://www.verisk.com/company/newsroom/cargo-theft-losses-surge-to-estimated-$725-million-in-2025-verisk-cargonet-analysis-reveals/
- Freight fraud: https://freightwaves.com/news/compromised-communications-linked-to-40-of-stolen-loads-in-highway-fraud-report
- FMCSA registration modernisation: https://www.fmcsa.dot.gov/registration/modernization-faqs
- CSA prioritisation preview: https://csa.fmcsa.dot.gov/prioritizationpreview
- Idle reduction: https://nacfe.org/technology-guide/idle-reduction
- Detention: https://www.supplychain247.com/article/truck-driver-detention-productivity-loss-ATRI-survey
