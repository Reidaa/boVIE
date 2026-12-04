# BoVIE

BoVIE collects job offers across multiple sources and delivers new ones to Discord.
The project started as a VIE/VIA bot, which is where the name comes from, but it now
tracks general job offers of any contract type. Its collectors cover company career sites
on Workday and Business France VIE/VIA listings.

Node.js 26, Bun 1.4, pnpm, PostgreSQL 19, and NATS JetStream are required.

This repository is a [Turborepo](https://turborepo.dev) monorepo and a
[pnpm workspace](https://pnpm.io/workspaces) of TypeScript packages. Each process runs on the
runtime that suits it: [Bun](https://bun.sh) runs the short-lived workers (the collectors and
`collector-store-migrate`), and Node.js runs the long-lived Discord services and
`discord-store-migrate`. The collector commands refuse to start on another runtime, and the
collectors' tests run on Bun too: Workday rejects Node's HTTP client with 429 responses. Both run the TypeScript sources without a compile step; `build`
bundles each command into one file for its Docker image.

| Directory | Contents | Toolchain |
| --- | --- | --- |
| `apps/` | Deployable services, one package and Docker target each | Bun (collectors), Node.js (Discord) |
| `packages/` | Shared TypeScript libraries | Bun and Node.js |
| `deploy/` | Broker and database configuration used by Compose and Railway | — |
| `.railway/` | Railway infrastructure as code (`railway.ts`) | pnpm |
| `tests/` | System tests across apps: architecture rules and complete NATS flows | Vitest |
| `scripts/` | `check-bundles.ts`, the isolated bundle check | Node.js |

Each deployable service has its own package, dependencies, command, and Docker target.
An app's directory, command, Docker target, Compose and Railway service, and NATS
account share one name. Its database uses the same name with underscores.
The root contains development tools and the one lockfile, `pnpm-lock.yaml`. Services do not
import other services. Tests enforce declared imports and run each service's bundle alone.

| App in `apps/` | Responsibility | Database | NATS access |
| --- | --- | --- | --- |
| `collector-business-france` | Collect Business France VIE/VIA offers and publish the new ones | `collector_business_france` | Publish `offers.business_france.v1`; create `OFFERS` if missing |
| `collector-workday` | Collect jobs from the configured Workday career sites and publish the new ones | `collector_workday` | Publish `offers.workday.v1`; create `OFFERS` if missing |
| `discord-intake` | Read offers from NATS and queue a Discord message for each new one | `discord` | Consume `OFFERS/discord-intake`; create it if missing |
| `discord-sender` | Post queued messages to the Discord webhook | `discord` | None |

Collectors run on schedules and publish new offers to NATS themselves. Each collector
receives only its own broker credentials. With Compose, it also receives only its own database
credentials. On Railway, all apps log in to PostgreSQL as its superuser; [ADR 0001](docs/adr/0001-service-based-services-with-one-offer-stream.md) explains why. `discord-intake` and
`discord-sender` run continuously.

A new broker needs no setup step. The first collector run creates the `OFFERS` stream.
`discord-intake` waits for the stream, then creates its own consumer. Afterwards,
`discord-intake` can update its own consumer but cannot delete it. No service can change
or delete the stream.

| Library in `packages/` | Contents |
| --- | --- |
| `offer-events` | The `OfferEvent` schema every app exchanges |
| `collector-store` | Collector database schema, page recording, `collector-store-migrate` |
| `discord-store` | Discord database schema (inbox and queued messages), `discord-store-migrate` |
| `nats-client` | NATS connection, stream and consumer names, stream settings and creation, the collectors' publisher |
| `postgres-common` | PostgreSQL connections (Drizzle), queue leases, migration runner |
| `cli-common` | `.env` loading, Click-style environment options, JSON logs, clean stops on SIGTERM |
| `test-support` | Test fixtures: disposable PostgreSQL databases and sample events |

Libraries never depend on an app. Each collector owns its offers and scan
checkpoints in its own database; the offers table records what it has already
published. `discord-intake` and `discord-sender` share the `discord` database.
With the Compose accounts, they cannot access collector databases. Collectors can run on different hosts.

[ADR 0001](docs/adr/0001-service-based-services-with-one-offer-stream.md) records why
the system uses coarse services that share one offer stream, and the rules for adding
sources and consumers. [ADR 0002](docs/adr/0002-offers-catalog-with-a-private-api.md)
records the planned offers catalog for the webapp; the [design doc](docs/offers-catalog.md)
has its pages, filters and build layers.

## Local setup

Install Node.js, Bun, and pnpm (`mise install` provides all of them).

```sh
pnpm install
cp .env.example .env
docker compose up -d --wait postgres nats
docker compose --profile workers build
docker compose --profile workers run --rm migrate-collector-business-france
docker compose --profile workers run --rm migrate-collector-workday
docker compose --profile workers run --rm migrate-discord
```

Compose provisions four databases, each owned by its own role that alone may connect to it,
persistent PostgreSQL/NATS volumes, and readiness checks. Its credentials are development
examples; ports bind to localhost. The initialization SQL runs only on a fresh PostgreSQL
volume. Provision separate secrets and TLS for a production deployment. Do not reuse the
local credentials there.

Each store declares its tables with Drizzle in `src/schema.ts`. After a schema change, run
`pnpm --filter @bovie/<store> db:generate` to add a SQL migration to `src/drizzle/`. The
`drizzle.__drizzle_migrations` table records the applied ones. Imports and collector startup do
not connect or create tables. To migrate an externally hosted database:

```sh
DATABASE_URL='postgres://user:password@host/collector_db' pnpm --filter @bovie/collector-store migrate
DATABASE_URL='postgres://user:password@host/discord' pnpm --filter @bovie/discord-store migrate
```

Run `collector-store-migrate` separately for each collector database. Each database has its own
migration history. The migration creates the database when it is missing; the
database user then needs the right to create it. Each image bundles its migration command. Percent-encode
reserved characters in URL passwords. Environment variables override `.env`.

## Collect offers

The default `.env` selects the Business France database and broker account.
Collectors need a running NATS broker. The first run creates the `OFFERS` stream:

```sh
pnpm --filter @bovie/collector-business-france start --limit 25 --country canada --specialization 'information systems'
```

Business France accepts `--geozone`/`-g`, `--country`/`-c`,
`--specialization`/`-s`, `--limit`, and `--debug`. Filters are repeatable;
`BUSINESS_FRANCE_REGION`, `BUSINESS_FRANCE_COUNTRY`, `BUSINESS_FRANCE_SPECIALIZATION`, `BUSINESS_FRANCE_LIMIT`, and
`BUSINESS_FRANCE_DEBUG` also work. The limit bounds search results inspected per run.
The collector reads the public API key from the Business France offers page.
Set `BUSINESS_FRANCE_API_KEY` to use another key first. After a 401 response,
the collector reads the key from the page and retries once.

Workday reads its boards from `WORKDAY_BOARDS`, a JSON list. The variable is required:
the collector exits before it connects to PostgreSQL or NATS when it is missing or empty.
In production, it is set on the Railway `collector-workday` service. Each board has its
public career site URL and company name. `searchText` and
`appliedFacets` are optional and go unchanged into Workday's job list request.
Empty values collect every job. `WORKDAY_LIMIT` (default 40) bounds the postings
inspected per board and run. The collector waits one second before each request.
Before it starts, the collector waits a random delay of up to `WORKDAY_START_JITTER` seconds
(default 300; 0 locally), so that production and PR environments on the same schedule do not
query Workday together. When Workday answers 429, 502, 503 or 504, the collector retries the
request up to 3 times: after the `Retry-After` delay (at most 60 s), or else after a random
delay of up to 2 s, 4 s, then 8 s.
A failed board does not stop the others, but it fails the run.

```sh
DATABASE_URL='postgres://collector_workday:local-collector-workday-only@127.0.0.1/collector_workday' NATS_USER=collector-workday NATS_PASSWORD=local-nats-collector-workday \
  pnpm --filter @bovie/collector-workday start \
  --boards '[{"url": "https://example.wd1.myworkdayjobs.com/Careers", "company": "Example", "searchText": "data"}]'
```

Read facet ids from the `facets` of a job list response. See the
[request contract](docs/workday-api.md).
[`apps/collector-workday/boards.schema.json`](apps/collector-workday/boards.schema.json) is the
JSON Schema of `WORKDAY_BOARDS`, generated from the collector's own validation
(`pnpm --filter @bovie/collector-workday schema`); a test keeps the two in step.

The collectors are one-shot commands. Schedule them independently with cron or
your deployment scheduler. Support is limited to **one active collector per
source**. Database uniqueness handles duplicate discovery; it does not coordinate
source rate limits or overlapping scans. Multiple collectors require a renewable
run lease or explicit partitioning and shared rate limiting first.

For each page, a collector publishes its new offers and waits for every JetStream
acknowledgment. Only then does it commit the offers and checkpoint together. A
failed fetch or publish commits nothing, and the next run publishes those offers
again under the same event IDs. Restarts replay from the beginning because
offset/ranked results can move; already-recorded IDs are not published again.
Each recorded offer stores a hash of its normalized content and `last_seen_at`,
the last time a scan returned it. Collectors do not yet publish updates or closures.
Checkpoints describe completed progress, not a stable upstream cursor. Offers
that disappear or move outside the configured scan window cannot be guaranteed.

## Discord

With `DISCORD_WEBHOOK_URL` set, start the independent background processes:

```sh
docker compose --profile workers up -d discord-intake discord-sender
```

This starts posting to the configured real webhook. Collectors remain separate:

```sh
docker compose --profile workers run --rm collector-business-france
docker compose --profile workers run --rm collector-workday
```

Collectors outside Compose also need `NATS_URL`, `NATS_USER`, and `NATS_PASSWORD`
for their own broker account. For the background processes, set
`DATABASE_URL` and the broker variables for the relevant owner, then use:

```sh
pnpm --filter @bovie/discord-intake start
pnpm --filter @bovie/discord-sender start
```

`discord-sender` only needs `discord` database credentials and `DISCORD_WEBHOOK_URL`.
`--once` drains currently eligible work and exits; future retries still need another
invocation. Without it, these commands poll continuously. On SIGTERM or SIGINT, they finish
the current message or delivery, close their connections and exit. With `--once`,
`discord-intake` exits when the stream does not exist yet.

Services only create missing NATS objects. To change the stream's limits, an operator
uses the `nats-setup` administrator account, for example with the `nats` CLI in the
`natsio/nats-box` image:

```sh
docker run --rm --network host natsio/nats-box \
  nats --server nats://127.0.0.1:4222 --user nats-setup --password local-nats-setup \
  --inbox-prefix _INBOX.nats-setup stream edit OFFERS --max-bytes 2GiB --force
```

The account may only receive replies on `_INBOX.nats-setup.>`, so keep `--inbox-prefix`.
Then change `STREAM_CONFIG` in `packages/nats-client` to match, so new brokers get the same limits.

## Delivery and recovery

- An event has `version=1`, a `type` (`discovered`, `updated`, or `closed`), UUID
  `event_id`, `source`, case-sensitive string `source_offer_id`, aware UTC
  `observed_at`, and normalized display fields. Collectors only publish
  discoveries today, and only discoveries notify. Cross-board deduplication is not included.
- `event_id` is derived from the source, offer ID, and type (plus the content hash
  for updates). A republished event keeps its ID and `Nats-Msg-Id`. The Discord
  inbox drops it even after the broker's two-minute deduplication window.
- `discord-intake` commits its inbox and pending delivery in one transaction, then
  acknowledges NATS. Lost acknowledgments cause safe redelivery. Invalid events
  are logged without their payload and retried, so operators can investigate
  without silently discarding them. Each retry of a failing message waits twice
  as long as the previous one, from 30 seconds up to one hour. The log names the
  message's stream sequence and delivery count.
- A collector run fails when its scan has returned no results for 12 hours, or
  never has. A broken source usually returns an empty list instead of an error.
- `packages/offer-events/test/contracts/offer_event_v1/` holds frozen published events. Every schema
  change must still parse them and derive the same event IDs; a change that cannot
  needs a new subject version. The test only checks that new code reads old
  events. `OfferEvent` rejects unknown top-level fields, so a new field also needs
  its consumers deployed before the collectors. Otherwise the old consumer retries
  the new events until it is updated.
- Delivery claims last 120 seconds. Transactions release locks before
  network calls; expired claims can be reclaimed. Completion and retry updates
  check the claim token and its unexpired lease. Database time governs leases.
- Failed work backs off from 10 seconds to one hour. HTTP delivery times out after
  15 seconds per network operation; NATS publish/ack waits are 10 seconds.
  A worker crash leaves pending work recoverable after its lease expires.
- Discord delivery is **at least once**. A crash after Discord accepts a message
  but before PostgreSQL records success can cause a duplicate. Exactly-once external
  delivery is not guaranteed.
- The local `OFFERS` stream uses file storage and limits retention. Messages stay
  after consumers acknowledge them, so more consumers can be added and a new
  consumer can replay history. Messages expire after 90 days. The 1 GiB bound
  uses `DiscardNew`: when full, publishes fail, collectors record nothing, and the
  next run retries. The single local NATS server is not highly available;
  production resilience needs a managed/replicated deployment and tested backups.

Inspect `deliveries` in the `discord` database: `completed_at IS NULL` identifies pending work;
`attempts`, `available_at`, and `lease_until` show retry progress. Fix the failing
dependency and leave workers running. Do not manually mark messages delivered.
Use JetStream consumer statistics to inspect pending/redelivered messages.
Completed rows and inbox deduplication records are retained; plan storage and
retention before deleting history. Back up all databases and the broker volume.

## Deployment and validation

Railway production has one Railway PostgreSQL server with a database per app, the focused services, private
connections, NATS storage, and collector schedules. `.railway/railway.ts` defines them as
Railway Infrastructure as Code. Railway deploys `main`. Railway creates a temporary copy for each pull request; copies do not post to Discord.
Use the [Railway deployment guide](docs/railway.md) for the initial deployment and updates.

Each service has a Dockerfile in its `apps/` directory. Docker builds use the repository
root as context, for example `docker build -f apps/collector-workday/Dockerfile -t bovie-collector-workday .`.
Each final image holds the service's runtime (Bun or Node.js) and two bundled files: the
service and its migration command.

```sh
pnpm exec turbo run lint format:check check test verify:packages
```

| Task | What it runs |
| --- | --- |
| `lint` | Biome lint over the repository |
| `format`, `format:check` | Biome format over the repository |
| `check` | TypeScript (`tsc`) in each package |
| `test` | Vitest in each package and in `tests/`; on Bun for the collectors and `collector-store` |
| `build` | `bun build` bundles each app command into its `dist/` |
| `verify:packages` | `scripts/check-bundles.ts` runs each bundle alone and checks the modules it contains |

Use `--filter`, for example `pnpm exec turbo run build --filter=@bovie/collector-workday`, to run one package
and its dependencies. The `Justfile` recipes call the same tasks.

To include integration tests, point these **test-only** variables at disposable
servers. The PostgreSQL fixture creates and drops uniquely named test databases and roles;
the NATS test creates and deletes its test stream. Never point them at production.

```sh
POSTGRES_TEST_ADMIN_URL='postgres://postgres:test-password@127.0.0.1:55432/postgres' \
NATS_TEST_URL='nats://127.0.0.1:42277' pnpm exec turbo run test
```

Without these variables, integration tests report skips. CI supplies real
PostgreSQL 19 and NATS JetStream. Source HTTP and Discord are mocked; tests never send
real notifications. The suite covers deduplication, rollback, leases, cross-domain
database access, lost acknowledgments, and both complete source flows.

`NATS_AUTH_TEST_URL` enables the additional deployment-permissions test against a
separate disposable broker running `deploy/nats.conf` with its documented local
passwords. CI runs this check too.

Service boundaries and delivery guarantees are in [service ownership](docs/services.md).
