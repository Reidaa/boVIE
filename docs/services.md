# Service ownership

The project collects general job offers from Workday career sites, and VIE/VIA offers from
Business France. The pnpm workspace separates three deployable services from six shared libraries.
Each service declares its own dependencies and has its own Dockerfile.
The root package installs development tools only.

| Library | Owns | Used by |
| --- | --- | --- |
| `offer-events` | Version-1 offer events with stable event IDs | Collectors, `discord-notifier` |
| `collector-store` | Published offers, content hashes, sightings, checkpoints, collector database migrations | Collectors |
| `discord-store` | Inbox, delivery state, Discord database migrations | `discord-notifier` |
| `postgres-common` | PostgreSQL connections, migration execution | Both storage libraries and database clients |
| `nats-client` | NATS connection, stream names and settings, stream creation, and the collectors' publisher | Collectors, `discord-notifier` |
| `cli-common` | Entrypoint environment loading, failure logging and clean stops | Deployable services |

A library cannot import a service. A service cannot import another service.
`tests/architecture.test.ts` checks these rules and declared dependencies.
`scripts/check-bundles.ts` runs each service's bundles alone, from an empty directory.
It checks entrypoints, bundled migrations, and the absence of unrelated service code.

Each worker has one role.
Collectors cannot send Discord messages.
Each collector publishes only its own source's subject.
Collectors create the `OFFERS` stream when it is missing. `discord-notifier` creates its own consumer.
That consumer keeps the name `discord-intake`, from the service that `discord-notifier` replaced:
a new consumer would replay offers older than the Discord inbox and post them again.
`discord-notifier` can update its own consumer, because NATS uses the same request to create and to update a consumer.
No service can update the stream or delete the stream or a consumer. Only the `nats-setup` administrator account can.
`discord-notifier` owns the `discord` database and never queries collector databases.

Collectors publish each page and wait for JetStream acknowledgments before recording it.
A crash in between republishes the same event IDs; the Discord inbox drops the duplicates.
Collection restarts replay from the beginning because search results can move between runs.
One active collector per source is the supported mode.
The stream keeps acknowledged messages for 90 days, so new consumers can replay them.
JetStream redelivers a message that is not acknowledged within 120 seconds. Discord delivery is at least once.
A crash after Discord accepts a message can produce a duplicate on retry.

One Workday collector scans every board in the required `WORKDAY_BOARDS` variable.
Railway sets it on the `collector-workday` service; the repository holds no board list. Each board has its own scan
checkpoint and silent-source check. A failed board fails the run after the other
boards finish. `source_offer_id` is `<tenant>/<site>/<jobPostingId>`.

The Compose passwords are local development examples. Railway generates its own credentials.
Use the [README](../README.md) for commands and the [Workday request contract](workday-api.md)
for observed API behavior.

Railway production uses one PostgreSQL server with a database per app, and
explicit Dockerfiles for application and broker services. Pull requests get temporary copies.
See [Railway deployment](railway.md).
Migration commands accept `--wait-timeout` for initial database startup.
Only connection attempts are retried. A failed schema migration stops deployment.
