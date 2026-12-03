-- Row-level security and grants (PLAN.md section 12). Idempotent; run after every migration by src/db/migrate.ts.
--
-- Every request that touches tenant data runs inside withOrg(), which sets:
--   app.org_id   the organisation being viewed
--   app.user_id  the signed-in user (used to list a user's own organisations)
-- Policies compare against these settings, so a bug in application filtering cannot leak another tenant's rows.

-- 1. Grants. The app role reads and writes tenant tables; reference tables are read-only.
GRANT USAGE ON SCHEMA public TO deepcluster_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO deepcluster_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO deepcluster_app;
REVOKE INSERT, UPDATE, DELETE ON markets, diesel_prices, providers, fmcsa_carriers FROM deepcluster_app;
-- Organisations: the app may change only the details a customer edits; plan, pilot and billing fields are written by
-- the system connection (Stripe webhook, operator console), so tenant code cannot grant itself a plan.
REVOKE UPDATE ON organizations FROM deepcluster_app;
GRANT UPDATE (name, dot_number, mc_number, time_zone, settings) ON organizations TO deepcluster_app;
REVOKE INSERT, UPDATE, DELETE ON billing_events FROM deepcluster_app;
-- Monitoring tables are system-only (worker, scripts, Operator Console, /api/health).
REVOKE ALL ON system_heartbeats, system_alerts, app_errors FROM deepcluster_app;
-- Support: customers open requests and post messages; status, priority and staff replies are written by the system
-- connection. Customers may only mark their own request resolved or reopen it (status, resolved_at, timestamps).
REVOKE UPDATE, DELETE ON support_requests, support_messages FROM deepcluster_app;
GRANT UPDATE (status, resolved_at, updated_at, last_customer_at) ON support_requests TO deepcluster_app;
-- Auth tables are only used through the owner connection by the auth library.
REVOKE ALL ON "user", "session", "account", "verification" FROM deepcluster_app;
GRANT SELECT (id, name, email, is_operator) ON "user" TO deepcluster_app;

-- 2. Tenant isolation on every table with an org_id column.
DO $$
DECLARE t record;
BEGIN
  FOR t IN
    SELECT c.table_name FROM information_schema.columns c
    JOIN information_schema.tables tb ON tb.table_name = c.table_name AND tb.table_schema = c.table_schema
    WHERE c.table_schema = 'public' AND c.column_name = 'org_id' AND tb.table_type = 'BASE TABLE'
      AND c.table_name NOT IN ('memberships')
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t.table_name);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t.table_name);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I TO deepcluster_app
         USING (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)
         WITH CHECK (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)',
      t.table_name);
  END LOOP;
END $$;

-- 3. Memberships: visible for the current organisation, and a user can see their own memberships in any organisation.
ALTER TABLE memberships ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON memberships;
CREATE POLICY tenant_isolation ON memberships TO deepcluster_app
  USING (
    org_id = nullif(current_setting('app.org_id', true), '')::uuid
    OR user_id = nullif(current_setting('app.user_id', true), '')
  )
  WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

-- 4. Organisations: the current organisation, plus any organisation the user belongs to.
ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON organizations;
CREATE POLICY tenant_isolation ON organizations TO deepcluster_app
  USING (
    id = nullif(current_setting('app.org_id', true), '')::uuid
    OR id IN (SELECT m.org_id FROM memberships m WHERE m.user_id = nullif(current_setting('app.user_id', true), ''))
  )
  WITH CHECK (id = nullif(current_setting('app.org_id', true), '')::uuid);

-- 5. Support messages written by the app role are always the customer's own: a staff reply can only come from the
-- system connection (Operator Console). Restrictive, so it applies on top of tenant isolation.
DROP POLICY IF EXISTS customer_messages_only ON support_messages;
CREATE POLICY customer_messages_only ON support_messages AS RESTRICTIVE FOR INSERT TO deepcluster_app
  WITH CHECK (author_type = 'customer');
-- Customers cannot mark a request "answered" or give themselves priority support their plan does not include.
DROP POLICY IF EXISTS customer_status_only ON support_requests;
DROP POLICY IF EXISTS customer_request_insert ON support_requests;
CREATE POLICY customer_request_insert ON support_requests AS RESTRICTIVE FOR INSERT TO deepcluster_app
  WITH CHECK (
    status = 'open'
    AND (priority = 'normal' OR EXISTS (SELECT 1 FROM organizations o WHERE o.id = org_id AND o.plan IN ('scale', 'enterprise')))
  );
DROP POLICY IF EXISTS customer_request_update ON support_requests;
CREATE POLICY customer_request_update ON support_requests AS RESTRICTIVE FOR UPDATE TO deepcluster_app
  USING (true)
  WITH CHECK (status IN ('open', 'resolved'));
