-- Run once per Postgres server as a superuser (docker-compose runs it automatically).
-- deepcluster_owner owns all tables and runs migrations. Table owners bypass row-level security,
-- so the owner connection is only used for migrations, auth and system tasks.
-- deepcluster_app is what the web app and worker use for tenant data; it cannot bypass RLS.
CREATE ROLE deepcluster_owner LOGIN PASSWORD 'owner_password';
CREATE ROLE deepcluster_app LOGIN PASSWORD 'app_password' NOBYPASSRLS;
CREATE DATABASE deepcluster OWNER deepcluster_owner;
