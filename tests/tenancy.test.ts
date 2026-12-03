/**
 * M0 acceptance: tenant isolation is enforced by the database, on every tenant table.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { appSql, withOrg, withUser } from "@/db/client";
import { systemDb, systemSql } from "@/db/system";
import * as s from "@/db/schema";

let A: string, B: string;
const userA = "user-a", userB = "user-b";

async function tenantTables(): Promise<string[]> {
  const rows = await systemSql<{ table_name: string }[]>`
    select c.table_name from information_schema.columns c
    join information_schema.tables t on t.table_name = c.table_name and t.table_schema = c.table_schema
    where c.table_schema = 'public' and c.column_name = 'org_id' and t.table_type = 'BASE TABLE' order by 1`;
  return rows.map((r) => r.table_name);
}

beforeAll(async () => {
  await systemDb.insert(s.user).values([
    { id: userA, name: "A", email: "a@example.com" },
    { id: userB, name: "B", email: "b@example.com" },
  ]).onConflictDoNothing();
  const [a] = await systemDb.insert(s.organizations).values({ name: "Org A", slug: `org-a-${Date.now()}` }).returning();
  const [b] = await systemDb.insert(s.organizations).values({ name: "Org B", slug: `org-b-${Date.now()}` }).returning();
  A = a!.id; B = b!.id;
  await systemDb.insert(s.memberships).values([{ orgId: A, userId: userA, role: "owner" }, { orgId: B, userId: userB, role: "owner" }]);
  // Written only by the system connection (Stripe webhook), so it is seeded that way.
  await systemDb.insert(s.billingEvents).values({ id: `evt_tenancy_${Date.now()}`, orgId: A, type: "test", payload: {} });

  // Give org A at least one row in every tenant table, so the cross-tenant reads below are meaningful.
  await withOrg({ orgId: A, userId: userA }, async (tx) => {
    const [truck] = await tx.insert(s.trucks).values({ orgId: A, unitNumber: "101" }).returning();
    const [trailer] = await tx.insert(s.trailers).values({ orgId: A, unitNumber: "T1" }).returning();
    const [driver] = await tx.insert(s.drivers).values({ orgId: A, name: "Driver A" }).returning();
    const [cust] = await tx.insert(s.customers).values({ orgId: A, name: "Broker A" }).returning();
    const [fac] = await tx.insert(s.facilities).values({ orgId: A, name: "DC 1", city: "Chicago", state: "IL" }).returning();
    const [load] = await tx.insert(s.loads).values({ orgId: A, reference: "L1", externalId: "L1", customerId: cust!.id, truckId: truck!.id, trailerId: trailer!.id, driverId: driver!.id }).returning();
    await tx.insert(s.loadStops).values({ orgId: A, loadId: load!.id, seq: 1, stopType: "pickup", facilityId: fac!.id });
    await tx.insert(s.loadCharges).values({ orgId: A, loadId: load!.id, chargeType: "linehaul", amountCents: 100000 });
    await tx.insert(s.fuelTransactions).values({ orgId: A, txnAt: new Date(), gallons: 100, pricePerGallonMilli: 3900, amountCents: 39000, externalId: "F1" });
    await tx.insert(s.telematicsDaily).values({ orgId: A, truckId: truck!.id, day: "2026-01-01" });
    await tx.insert(s.hosDaily).values({ orgId: A, driverId: driver!.id, day: "2026-01-01" });
    await tx.insert(s.safetyEvents).values({ orgId: A, occurredAt: new Date(), eventType: "harsh_brake" });
    await tx.insert(s.maintenanceEvents).values({ orgId: A, serviceDate: "2026-01-01", category: "pm" });
    await tx.insert(s.expenses).values({ orgId: A, expenseDate: "2026-01-01", category: "insurance", amountCents: 1 });
    await tx.insert(s.invoices).values({ orgId: A, amountCents: 1 });
    const [integ] = await tx.insert(s.integrations).values({ orgId: A, providerKey: "motive", method: "file" }).returning();
    await tx.insert(s.integrationRequests).values({ orgId: A, systemName: "X", category: "tms" });
    await tx.insert(s.integrationRuns).values({ orgId: A, integrationId: integ!.id, trigger: "manual" });
    const [batch] = await tx.insert(s.importBatches).values({ orgId: A, sourceName: "x", entity: "loads", integrationId: integ!.id }).returning();
    await tx.insert(s.rawRecords).values({ orgId: A, batchId: batch!.id, entity: "loads", rowNumber: 1, payload: {}, hash: "h" });
    await tx.insert(s.columnMappings).values({ orgId: A, sourceName: "x", entity: "loads", mapping: {} });
    await tx.insert(s.entityLinks).values({ orgId: A, entity: "truck", source: "x", externalRef: "101", entityId: truck!.id });
    await tx.insert(s.costModels).values({ orgId: A, effectiveFrom: "2000-01-01", params: {} });
    await tx.insert(s.factLoad).values({ orgId: A, loadId: load!.id });
    await tx.insert(s.factTruckDay).values({ orgId: A, truckId: truck!.id, day: "2026-01-01", weekStart: "2025-12-29", monthStart: "2026-01-01", status: "idle" });
    await tx.insert(s.dataQualityRuns).values({ orgId: A, score: 90, findings: [] });
    await tx.insert(s.insights).values({ orgId: A, detector: "d", fingerprint: "f", category: "data", title: "t", summary: "s", action: "a" });
    await tx.insert(s.briefings).values({ orgId: A, periodStart: "2026-01-01", periodEnd: "2026-01-07", content: {}, snapshot: {}, generator: "template" });
    await tx.insert(s.insightRuns).values({ orgId: A, trigger: "manual" });
    await tx.insert(s.notificationPrefs).values({ orgId: A, userId: userA, weeklyBriefing: false });
    const [conv] = await tx.insert(s.conversations).values({ orgId: A, userId: userA }).returning();
    await tx.insert(s.messages).values({ orgId: A, conversationId: conv!.id, role: "user", content: "hi" });
    await tx.insert(s.unansweredQuestions).values({ orgId: A, question: "q" });
    await tx.insert(s.aiUsage).values({ orgId: A, feature: "f", model: "m" });
    const [req] = await tx.insert(s.supportRequests).values({ orgId: A, userId: userA, subject: "Help" }).returning();
    await tx.insert(s.supportMessages).values({ orgId: A, requestId: req!.id, authorType: "customer", userId: userA, body: "Please help" });
  });
  await systemDb.insert(s.operatorGrants).values({ orgId: A, expiresAt: new Date(Date.now() + 86_400_000) });
  await systemDb.insert(s.auditLog).values({ orgId: A, action: "test" });
});

afterAll(async () => {
  await appSql.end();
  await systemSql.end();
});

describe("row-level security", () => {
  it("is enabled with a policy on every table that has an org_id column", async () => {
    const tables = await tenantTables();
    expect(tables.length).toBeGreaterThan(30);
    const rows = await systemSql<{ relname: string; relrowsecurity: boolean; policies: number }[]>`
      select c.relname, c.relrowsecurity, (select count(*)::int from pg_policies p where p.tablename = c.relname) as policies
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relname = any(${tables})`;
    for (const r of rows) {
      expect.soft(r.relrowsecurity, `${r.relname} RLS`).toBe(true);
      expect.soft(r.policies, `${r.relname} policy`).toBeGreaterThan(0);
    }
  });

  it("org A really has data in every tenant table", async () => {
    for (const t of await tenantTables()) {
      const [r] = await systemSql.unsafe(`select count(*)::int as n from "${t}" where org_id = $1`, [A]);
      expect.soft(r!.n, t).toBeGreaterThan(0);
    }
  });

  it("org A's own context can read its data", async () => {
    const n = await withOrg({ orgId: A, userId: userA }, async (tx) => (await tx.select().from(s.loads)).length);
    expect(n).toBe(1);
  });

  it("org B cannot read any of org A's rows in any table", async () => {
    for (const t of await tenantTables()) {
      const n = await withOrg({ orgId: B, userId: userB }, async (tx) => {
        const r = await tx.execute(sql.raw(`select count(*)::int as n from "${t}" where org_id = '${A}'`));
        return (r as unknown as { n: number }[])[0]!.n;
      });
      expect.soft(n, t).toBe(0);
    }
  });

  it("returns nothing when no organisation is set", async () => {
    const r = await appSql.begin(async (tx) => tx`select count(*)::int as n from loads`);
    expect(r[0]!.n).toBe(0);
  });

  it("org B cannot write rows into org A", async () => {
    await expect(withOrg({ orgId: B, userId: userB }, (tx) => tx.insert(s.trucks).values({ orgId: A, unitNumber: "evil" }))).rejects.toThrow();
  });

  it("org B cannot update or delete org A's rows", async () => {
    await withOrg({ orgId: B, userId: userB }, async (tx) => {
      await tx.update(s.trucks).set({ unitNumber: "hacked" });
      await tx.delete(s.loads);
    });
    const units = await withOrg({ orgId: A }, (tx) => tx.select({ u: s.trucks.unitNumber }).from(s.trucks));
    expect(units.map((x) => x.u)).toEqual(["101"]);
  });

  it("lists only a user's own organisations", async () => {
    const orgs = await withUser(userB, (tx) => tx.select({ id: s.organizations.id }).from(s.organizations));
    expect(orgs.map((o) => o.id)).toEqual([B]);
  });

  it("reference data is read-only for the app role", async () => {
    await expect(appSql`insert into markets (code, name, state, region, lat, lon) values ('X','X','X','X',0,0)`).rejects.toThrow();
    const [m] = await appSql`select count(*)::int as n from markets`;
    expect(m!.n).toBeGreaterThan(100);
  });

  it("the app role cannot read password hashes or sessions", async () => {
    await expect(appSql`select password from account limit 1`).rejects.toThrow();
    await expect(appSql`select token from session limit 1`).rejects.toThrow();
  });
});
