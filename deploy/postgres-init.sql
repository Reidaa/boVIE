-- Disposable/local development accounts. Provision independent secrets in production.
-- Each app's role owns its database. Only that role (and the superuser) may connect to it.
CREATE ROLE collector_business_france LOGIN PASSWORD 'local-collector-business-france-only';
CREATE ROLE collector_workday LOGIN PASSWORD 'local-collector-workday-only';
CREATE ROLE discord LOGIN PASSWORD 'local-discord-only';
CREATE DATABASE collector_business_france OWNER collector_business_france;
CREATE DATABASE collector_workday OWNER collector_workday;
CREATE DATABASE discord OWNER discord;
REVOKE CONNECT ON DATABASE collector_business_france FROM PUBLIC;
REVOKE CONNECT ON DATABASE collector_workday FROM PUBLIC;
REVOKE CONNECT ON DATABASE discord FROM PUBLIC;
